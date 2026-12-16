import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { PublicUser } from '@sports-duel/shared';
import { useAuth } from './lib/auth';
import { api } from './lib/api';
import { Layout } from './components/Layout';
import { Spinner } from './components/Spinner';
import { AuthPage } from './pages/AuthPage';
import { MainMenu } from './pages/MainMenu';
import { ArenaPage } from './pages/ArenaPage';
import { CollectionPage } from './pages/CollectionPage';
import { DeckBuilderPage } from './pages/DeckBuilderPage';
import { ProfilePage } from './pages/ProfilePage';
import { ComingSoonPage } from './pages/ComingSoonPage';
import { MatchPage } from './pages/MatchPage';

function Protected() {
  const { token, user, setUser, logout } = useAuth();
  const [checking, setChecking] = useState(!!token && !user);
  useEffect(() => {
    if (token && !user) {
      api<{ user: PublicUser }>('/api/auth/me').then((r) => setUser(r.user)).catch(() => logout()).finally(() => setChecking(false));
    }
  }, [token, user, setUser, logout]);
  if (!token) return <Navigate to="/login" replace />;
  if (checking || !user) return <Spinner label="Oturum doğrulanıyor…" />;
  return <Layout />;
}

export function App() {
  const token = useAuth((s) => s.token);
  return (
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/login" element={token ? <Navigate to="/" replace /> : <AuthPage />} />
        <Route element={<Protected />}>
          <Route path="/" element={<MainMenu />} />
          <Route path="/arena/:sport" element={<ArenaPage />} />
          <Route path="/collection" element={<CollectionPage />} />
          <Route path="/decks/:sport" element={<DeckBuilderPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/soon/:section" element={<ComingSoonPage />} />
          <Route path="/match/:id" element={<MatchPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
