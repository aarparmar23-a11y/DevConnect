from abc import ABC, abstractmethod
from io import BytesIO
from pathlib import Path
from typing import Optional
from urllib.parse import quote

import httpx
from minio import Minio
from minio.error import S3Error

from app.core.config import get_settings
from app.core.logging import logger


class StorageBackend(ABC):
    @abstractmethod
    def save(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        ...

    @abstractmethod
    def read(self, key: str) -> bytes:
        ...

    @abstractmethod
    def delete(self, key: str) -> None:
        ...

    @abstractmethod
    def exists(self, key: str) -> bool:
        ...


class LocalStorageBackend(StorageBackend):
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _resolve_safe(self, key: str) -> Path:
        clean_key = key.lstrip("/\\")
        target = (self.root / clean_key).resolve()
        if target != self.root and self.root not in target.parents:
            raise ValueError("Invalid storage key path")
        return target

    def save(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        target = self._resolve_safe(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return key

    def read(self, key: str) -> bytes:
        target = self._resolve_safe(key)
        if not target.exists():
            raise FileNotFoundError(f"Object not found: {key}")
        return target.read_bytes()

    def delete(self, key: str) -> None:
        target = self._resolve_safe(key)
        if target.exists():
            target.unlink()

    def exists(self, key: str) -> bool:
        target = self._resolve_safe(key)
        return target.exists()


class MinIOStorageBackend(StorageBackend):
    """MinIO / S3-compatible storage backend ready for object storage."""

    def __init__(
        self,
        endpoint: str,
        access_key: str,
        secret_key: str,
        bucket: str,
        secure: bool = False,
    ):
        self.bucket = bucket
        self.client = Minio(
            endpoint,
            access_key=access_key,
            secret_key=secret_key,
            secure=secure,
        )
        try:
            if not self.client.bucket_exists(bucket):
                self.client.make_bucket(bucket)
        except Exception as exc:
            logger.warning("MinIO bucket check skipped/failed: %s", exc)

    def save(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        self.client.put_object(
            self.bucket,
            key,
            BytesIO(data),
            length=len(data),
            content_type=content_type,
        )
        return key

    def read(self, key: str) -> bytes:
        response = self.client.get_object(self.bucket, key)
        try:
            return response.read()
        finally:
            response.close()
            response.release_conn()

    def delete(self, key: str) -> None:
        try:
            self.client.remove_object(self.bucket, key)
        except S3Error as exc:
            logger.warning("MinIO delete failed for %s: %s", key, exc)

    def exists(self, key: str) -> bool:
        try:
            self.client.stat_object(self.bucket, key)
            return True
        except S3Error:
            return False


class SupabaseStorageBackend(StorageBackend):
    """
    Supabase Storage backend using the private Storage REST API and server-side
    service role key. Files stay private in Supabase Storage and are served only
    after DevSpace RBAC/FilePermission verification.
    """

    def __init__(self, supabase_url: str, service_role_key: str, bucket: str):
        if not supabase_url or not service_role_key:
            raise ValueError(
                "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set when STORAGE_BACKEND=supabase"
            )
        self.base_url = f"{supabase_url.rstrip('/')}/storage/v1"
        self.bucket = bucket
        self.headers = {
            "Authorization": f"Bearer {service_role_key}",
            "apikey": service_role_key,
        }
        self._ensure_bucket()

    def _ensure_bucket(self) -> None:
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.get(f"{self.base_url}/bucket/{self.bucket}", headers=self.headers)
                if resp.status_code == 404 or (
                    resp.status_code == 400 and "not found" in resp.text.lower()
                ):
                    create_resp = client.post(
                        f"{self.base_url}/bucket",
                        headers={**self.headers, "Content-Type": "application/json"},
                        json={"id": self.bucket, "name": self.bucket, "public": False},
                    )
                    if create_resp.status_code >= 400:
                        logger.warning(
                            "Could not auto-create Supabase bucket %s: %s",
                            self.bucket,
                            create_resp.text,
                        )
        except Exception as exc:
            logger.warning("Supabase bucket check skipped/failed: %s", exc)

    def _object_url(self, key: str) -> str:
        clean_key = key.lstrip("/")
        encoded_key = quote(clean_key, safe="/")
        return f"{self.base_url}/object/{self.bucket}/{encoded_key}"

    def save(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
        with httpx.Client(timeout=60.0) as client:
            resp = client.post(
                self._object_url(key),
                headers={
                    **self.headers,
                    "Content-Type": content_type,
                    "x-upsert": "true",
                },
                content=data,
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"Supabase Storage upload failed ({resp.status_code}): {resp.text}")
        return key

    def read(self, key: str) -> bytes:
        with httpx.Client(timeout=60.0) as client:
            resp = client.get(self._object_url(key), headers=self.headers)
            if resp.status_code == 404 or resp.status_code == 400:
                raise FileNotFoundError(f"Object not found in Supabase Storage: {key}")
            if resp.status_code >= 400:
                raise RuntimeError(f"Supabase Storage download failed ({resp.status_code}): {resp.text}")
            return resp.content

    def delete(self, key: str) -> None:
        try:
            with httpx.Client(timeout=20.0) as client:
                resp = client.delete(self._object_url(key), headers=self.headers)
                if resp.status_code >= 400 and resp.status_code != 404:
                    logger.warning("Supabase delete failed for %s: %s", key, resp.text)
        except Exception as exc:
            logger.warning("Supabase delete error for %s: %s", key, exc)

    def exists(self, key: str) -> bool:
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.head(self._object_url(key), headers=self.headers)
                return resp.status_code == 200
        except Exception:
            return False


_storage_instance: Optional[StorageBackend] = None


def get_storage_backend() -> StorageBackend:
    global _storage_instance
    if _storage_instance is None:
        settings = get_settings()
        backend = settings.STORAGE_BACKEND.lower()
        if backend == "supabase":
            _storage_instance = SupabaseStorageBackend(
                supabase_url=settings.SUPABASE_URL,
                service_role_key=settings.SUPABASE_SERVICE_ROLE_KEY,
                bucket=settings.SUPABASE_STORAGE_BUCKET,
            )
        elif backend == "minio":
            _storage_instance = MinIOStorageBackend(
                endpoint=settings.MINIO_ENDPOINT,
                access_key=settings.MINIO_ACCESS_KEY,
                secret_key=settings.MINIO_SECRET_KEY,
                bucket=settings.MINIO_BUCKET,
                secure=settings.MINIO_SECURE,
            )
        else:
            _storage_instance = LocalStorageBackend(settings.storage_root)
    return _storage_instance
