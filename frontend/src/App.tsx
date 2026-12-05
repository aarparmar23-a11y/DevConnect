import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { WorkspaceProvider } from './contexts/WorkspaceContext';
import { WebSocketProvider } from './contexts/WebSocketContext';
import { AppShell } from './components/layout/AppShell';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { WorkspaceDashboard } from './pages/WorkspaceDashboard';
import { ProjectOverview } from './pages/ProjectOverview';
import { ChatPage } from './pages/ChatPage';
import { FilesPage } from './pages/FilesPage';
import { KanbanPage } from './pages/KanbanPage';
import { GitHubPage } from './pages/GitHubPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SettingsPage } from './pages/SettingsPage';
import { InviteAcceptPage } from './pages/InviteAcceptPage';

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
                    <Route path="projects/:projectId/tasks" element={<KanbanPage />} />
                    <Route path="projects/:projectId/files" element={<FilesPage />} />
                    <Route path="projects/:projectId/github" element={<GitHubPage />} />
                  </Route>

                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </BrowserRouter>
            </WebSocketProvider>
          </WorkspaceProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
