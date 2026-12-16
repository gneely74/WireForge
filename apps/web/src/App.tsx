import React, { useEffect } from "react";
import { Header } from "./components/Header.js";
import { NewsWire } from "./components/NewsWire.js";
import { ForgeWireSurface } from "./components/ForgeWireSurface.js";
import { FORGE_UI_V1_WIRE_FLAG, resolveForgeUiFlag } from "./lib/forgeUiFlags.js";
import { OptionsFlow } from "./components/OptionsFlow.js";
import { SignalsScanner } from "./components/SignalsScanner.js";
import { CorporateCalendar } from "./components/CorporateCalendar.js";
import { AudioSquawk } from "./components/AudioSquawk.js";
import { MiniChartModal } from "./components/MiniChartModal.js";
import { ArticleModal } from "./components/ArticleModal.js";
import { WatchlistManagerModal } from "./components/WatchlistManagerModal.js";
import { MacroDashboard } from "./components/MacroDashboard.js";
import { MacroDeepDiveModal } from "./components/MacroDeepDiveModal.js";
import { BiotechDetailModal } from "./components/BiotechDetailModal.js";
import { useWireWebSocket } from "./hooks/useWireWebSocket.js";
import { useWireForgeStore } from "./store/wireforge-store.js";

/**
 * Root WireForge terminal application.
 * Wraps the live NewsWire feed in {@link ForgeWireSurface} only when the
 * default-off `FORGE_UI_V1_WIRE` surface flag is enabled.
 */
export const App: React.FC = () => {
  const { isConnected } = useWireWebSocket();
  const wireEnvFlag = (import.meta as unknown as { env?: Record<string, string | undefined> })
    .env?.VITE_FORGE_UI_V1_WIRE;
  const forgeWireEnabled = resolveForgeUiFlag(FORGE_UI_V1_WIRE_FLAG, wireEnvFlag);
  const renderNewsWire = () =>
    forgeWireEnabled ? (
      <ForgeWireSurface isConnected={isConnected}>
        <NewsWire />
      </ForgeWireSurface>
    ) : (
      <NewsWire />
    );
  const {
    activeTab,
    setNewsArticles,
    setFlowTrades,
    setSignals,
    setEcosystemHealth,
    setWatchlists,
  } = useWireForgeStore();

  // Cross-Window and Cross-Screen sync with ChartForge (Symbol + Watchlist)
  useEffect(() => {
    const refreshWatchlists = () => {
      fetch("/v1/watchlists")
        .then((res) => res.json())
        .then((data) => {
          if (data.data && Array.isArray(data.data)) {
            setWatchlists(data.data);
          }
        })
        .catch(() => {});
    };

    let symbolChannel: BroadcastChannel | null = null;
    let watchlistChannel: BroadcastChannel | null = null;

    if (typeof BroadcastChannel !== "undefined") {
      // 1. Symbol Sync (same origin / tab group)
      symbolChannel = new BroadcastChannel("chartforge_symbol_sync");
      symbolChannel.onmessage = (event) => {
        const sym = (event.data?.ticker || event.data?.symbol)?.toUpperCase();
        if (sym) {
          useWireForgeStore.setState({ selectedTicker: sym });
        }
      };

      // 2. Watchlist Sync
      watchlistChannel = new BroadcastChannel("wireforge_watchlist_sync");
      watchlistChannel.onmessage = refreshWatchlists;
    }

    // 3. Tab Focus listener: automatically re-sync when trader switches or focuses tab
    window.addEventListener("focus", refreshWatchlists);

    // 4. Background periodic poller (every 12s) ensuring state stays synchronized across ports
    const interval = setInterval(refreshWatchlists, 12000);

    return () => {
      symbolChannel?.close();
      watchlistChannel?.close();
      window.removeEventListener("focus", refreshWatchlists);
      clearInterval(interval);
    };
  }, [setWatchlists]);

  // Initial Data Bootstrap
  useEffect(() => {
    // 0. Fetch Initial Watchlists
    fetch("/v1/watchlists")
      .then((res) => res.json())
      .then((data) => {
        if (data.data) setWatchlists(data.data);
      })
      .catch((err) => console.error("Failed to load initial watchlists:", err));

    // 1. Fetch News (Load 250 authentic articles for instant stream population)
    fetch("/v1/news?limit=250")
      .then((res) => res.json())
      .then((data) => {
        if (data.data) setNewsArticles(data.data);
      })
      .catch((err) => console.error("Failed to load initial news:", err));

    // 2. Fetch Options Flow
    fetch("/v1/flow?limit=500")
      .then((res) => res.json())
      .then((data) => {
        if (data.data) setFlowTrades(data.data, data.total);
      })
      .catch((err) => console.error("Failed to load initial flow:", err));

    // 3. Fetch Signals
    fetch("/v1/signals")
      .then((res) => res.json())
      .then((data) => {
        if (data.data) setSignals(data.data);
      })
      .catch((err) => console.error("Failed to load initial signals:", err));

    // 4. Fetch Ecosystem Status
    fetch("/v1/ecosystem/status")
      .then((res) => res.json())
      .then((data) => {
        if (data.data) setEcosystemHealth(data.data);
      })
      .catch((err) => console.error("Failed to load ecosystem health:", err));

    // Periodic ecosystem refresh (every 30s)
    const timer = setInterval(() => {
      fetch("/v1/ecosystem/status")
        .then((res) => res.json())
        .then((data) => {
          if (data.data) setEcosystemHealth(data.data);
        })
        .catch(() => {});
    }, 30000);

    return () => clearInterval(timer);
  }, [setWatchlists, setNewsArticles, setFlowTrades, setSignals, setEcosystemHealth]);

  return (
    <div className="flex flex-col w-screen h-screen bg-[#0a0d14] text-[#d1d4dc] overflow-hidden">
      {/* Top Main Navigation & Regime Ribbon */}
      <Header isConnected={isConnected} />

      {/* Main Terminal Body */}
      <main className="flex-1 flex overflow-hidden">
        {activeTab === "split" && (
          <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 h-full overflow-hidden">
            {renderNewsWire()}
            <OptionsFlow />
          </div>
        )}

        {activeTab === "news" && (
          <div className="flex-1 h-full overflow-hidden">
            {renderNewsWire()}
          </div>
        )}

        {activeTab === "flow" && (
          <div className="flex-1 h-full overflow-hidden">
            <OptionsFlow />
          </div>
        )}

        {activeTab === "signals" && (
          <div className="flex-1 h-full overflow-hidden">
            <SignalsScanner />
          </div>
        )}

        {activeTab === "calendars" && (
          <div className="flex-1 h-full overflow-hidden">
            <CorporateCalendar />
          </div>
        )}

        {activeTab === "macro" && (
          <div className="flex-1 h-full overflow-hidden">
            <MacroDashboard />
          </div>
        )}
      </main>

      {/* Modals and Overlays */}
      <AudioSquawk />
      <MiniChartModal />
      <ArticleModal />
      <WatchlistManagerModal />
      <MacroDeepDiveModal />
      <BiotechDetailModal />
    </div>
  );
};
