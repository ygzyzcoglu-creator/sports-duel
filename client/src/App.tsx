import { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { PublicUser } from '@sports-duel/shared';
import { refreshSession, useAuth } from './lib/auth';
import { connectRealtime, disconnectRealtime } from './lib/socket';
import { api } from './lib/api';
import { Layout } from './components/Layout';
import { Spinner } from './components/Spinner';
import { AuthPage } from './pages/AuthPage';
import { MainMenu } from './pages/MainMenu';


// Route-level code splitting: each screen is its own chunk, loaded on first visit.
const page = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) => lazy(() => load().then((m) => ({ default: m[name] })));
const ArenaPage = page(() => import('./pages/ArenaPage'), 'ArenaPage');
const CollectionPage = page(() => import('./pages/CollectionPage'), 'CollectionPage');
const DeckBuilderPage = page(() => import('./pages/DeckBuilderPage'), 'DeckBuilderPage');
const ProfilePage = page(() => import('./pages/ProfilePage'), 'ProfilePage');
const ComingSoonPage = page(() => import('./pages/ComingSoonPage'), 'ComingSoonPage');
const MatchPage = page(() => import('./pages/MatchPage'), 'MatchPage');
const OnlinePage = page(() => import('./pages/OnlinePage'), 'OnlinePage');
const FriendsPage = page(() => import('./pages/FriendsPage'), 'FriendsPage');
const LeaguesPage = page(() => import('./pages/LeaguesPage'), 'LeaguesPage');
const LeagueDetailPage = page(() => import('./pages/LeagueDetailPage'), 'LeagueDetailPage');
const RankingsPage = page(() => import('./pages/RankingsPage'), 'RankingsPage');
const PlayerPage = page(() => import('./pages/PlayerPage'), 'PlayerPage');
const PacksPage = page(() => import('./pages/PacksPage'), 'PacksPage');
const MarketPage = page(() => import('./pages/MarketPage'), 'MarketPage');
const QuestsPage = page(() => import('./pages/QuestsPage'), 'QuestsPage');
const LegalPage = page(() => import('./pages/LegalPage'), 'LegalPage');
const AdminPage = page(() => import('./pages/AdminPage'), 'AdminPage');
const ShopPage = page(() => import('./pages/ShopPage'), 'ShopPage');
const SandboxCheckoutPage = page(() => import('./pages/ShopPage'), 'SandboxCheckoutPage');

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
    <BrowserRouter>
      <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/login" element={token ? <Navigate to="/" replace /> : <AuthPage />} />
        <Route path="/legal/:doc" element={<LegalPage />} />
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
          <Route path="/admin" element={<AdminPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
