import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { WorkspaceProvider } from './contexts/WorkspaceContext';
import { WebSocketProvider } from './contexts/WebSocketContext';
import { AppShell } from './components/layout/AppShell';

const LandingPage = lazy(() => import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const AuthPage = lazy(() => import('./pages/AuthPage').then((m) => ({ default: m.AuthPage })));
const WorkspaceDashboard = lazy(() =>
  import('./pages/WorkspaceDashboard').then((m) => ({ default: m.WorkspaceDashboard }))
);
const ProjectOverview = lazy(() =>
  import('./pages/ProjectOverview').then((m) => ({ default: m.ProjectOverview }))
);
const ChatPage = lazy(() => import('./pages/ChatPage').then((m) => ({ default: m.ChatPage })));
const FilesPage = lazy(() => import('./pages/FilesPage').then((m) => ({ default: m.FilesPage })));
const NoticeBoardPage = lazy(() =>
  import('./pages/NoticeBoardPage').then((m) => ({ default: m.NoticeBoardPage }))
);
const GitHubPage = lazy(() => import('./pages/GitHubPage').then((m) => ({ default: m.GitHubPage })));
const NotificationsPage = lazy(() =>
  import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const InviteAcceptPage = lazy(() =>
  import('./pages/InviteAcceptPage').then((m) => ({ default: m.InviteAcceptPage }))
);

function RouteFallback() {
  return (
    <div className="h-full min-h-[240px] surface-canvas flex items-center justify-center text-xs font-mono text-secondary">
      Loading…
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="h-[100dvh] surface-canvas flex items-center justify-center text-sm text-secondary">
        Loading DevSpace…
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <WorkspaceProvider>
            <WebSocketProvider>
              <BrowserRouter>
                <Suspense fallback={<RouteFallback />}>
                  <Routes>
                    <Route path="/" element={<LandingPage />} />
                    <Route path="/login" element={<AuthPage initialMode="login" />} />
                    <Route path="/register" element={<AuthPage initialMode="register" />} />
                    <Route path="/reset-password" element={<AuthPage initialMode="reset" />} />
                    <Route path="/invite/:token" element={<InviteAcceptPage mode="workspace" />} />
                    <Route path="/project-invite/:token" element={<InviteAcceptPage mode="project" />} />
                    <Route
                      path="/github/callback"
                      element={
                        <ProtectedRoute>
                          <AppShell />
                        </ProtectedRoute>
                      }
                    >
                      <Route index element={<GitHubPage />} />
                    </Route>

                    <Route
                      path="/app"
                      element={
                        <ProtectedRoute>
                          <AppShell />
                        </ProtectedRoute>
                      }
                    >
                      <Route index element={<WorkspaceDashboard />} />
                      <Route path="notifications" element={<NotificationsPage />} />
                      <Route path="settings" element={<SettingsPage />} />
                      <Route path="dm/:threadId" element={<ChatPage />} />
                      <Route path="projects/:projectId" element={<ProjectOverview />} />
                      <Route path="projects/:projectId/chat" element={<ChatPage />} />
                      <Route path="projects/:projectId/tasks" element={<NoticeBoardPage />} />
                      <Route path="projects/:projectId/files" element={<FilesPage />} />
                      <Route path="projects/:projectId/github" element={<GitHubPage />} />
                    </Route>

                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </BrowserRouter>
            </WebSocketProvider>
          </WorkspaceProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
