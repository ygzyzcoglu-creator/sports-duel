import { PacksPage } from './pages/PacksPage';
import { ShopPage, SandboxCheckoutPage } from './pages/ShopPage';
import { MarketPage } from './pages/MarketPage';
import { QuestsPage } from './pages/QuestsPage';
import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { PublicUser } from '@sports-duel/shared';
import { refreshSession, useAuth } from './lib/auth';
import { connectRealtime, disconnectRealtime } from './lib/socket';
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
import { OnlinePage } from './pages/OnlinePage';
import { FriendsPage } from './pages/FriendsPage';
import { LeaguesPage } from './pages/LeaguesPage';
import { LeagueDetailPage } from './pages/LeagueDetailPage';
import { RankingsPage } from './pages/RankingsPage';
import { PlayerPage } from './pages/PlayerPage';

// One silent attempt per page load to resume a session from the refresh cookie.
let resumeAttempt: Promise<string | null> | null = null;

function Protected() {
  const { token, user, setUser, logout } = useAuth();
  const [checking, setChecking] = useState(!!token && !user);
  const [resuming, setResuming] = useState(!token);
  useEffect(() => {
    if (!token) {
      resumeAttempt ??= refreshSession();
      resumeAttempt.finally(() => setResuming(false));
    }
  }, [token]);
  useEffect(() => {
    if (token && !user) {
      api<{ user: PublicUser }>('/api/auth/me').then((r) => setUser(r.user)).catch(() => logout()).finally(() => setChecking(false));
    }
  }, [token, user, setUser, logout]);
  useEffect(() => {
    if (!user) return;
    connectRealtime();
    return () => disconnectRealtime();
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!token && resuming) return <Spinner label="Oturum yükleniyor…" />;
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
          <Route path="/online" element={<OnlinePage />} />
          <Route path="/friends" element={<FriendsPage />} />
          <Route path="/leagues" element={<LeaguesPage />} />
          <Route path="/leagues/:id" element={<LeagueDetailPage />} />
          <Route path="/rankings" element={<RankingsPage />} />
          <Route path="/players/:username" element={<PlayerPage />} />
          <Route path="/packs" element={<PacksPage />} />
          <Route path="/shop" element={<ShopPage />} />
          <Route path="/shop/sandbox/:id" element={<SandboxCheckoutPage />} />
          <Route path="/market" element={<MarketPage />} />
          <Route path="/quests" element={<QuestsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
