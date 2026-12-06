import { observer } from "mobx-react-lite";
import { useEffect, useMemo, useState } from "react";
import { Loader } from "lucide-react";

import VisualizerStore from "./store";
import Header from "./header";
import AlgorithmSidebar from "./algorithms/sidebar";
import SettingsSidebar from "./settings";
import GraphRenderer from "./renderer";
import { StoreProvider } from "./hooks/use-store";
import CodeOutputDrawer from "./drawer";
import BenchmarkTimingOverlay from "./benchmark-timing-overlay";
import { ProductTour, VisualizerUiProvider } from "./user-guide";
import ALL_ALGORITHMS from "./algorithms/implementations";

import {
  AiFrameHost,
  isAiAssistAvailable,
  LeaveWorkspaceDialog,
} from "~/features/ai-assist";
import { isBenchmarkTimingEnabled } from "~/igraph/benchmark-timing";
import { perfExpose } from "~/lib/perf-probe";

const Visualizer = observer(() => {
  const [store] = useState(() => new VisualizerStore());

  useEffect(() => {
    perfExpose("store", store);
    perfExpose("algorithms", ALL_ALGORITHMS);
    store.initialize();
    return () => store.cleanup();
  }, []);

  const isInitialized = useMemo(
    () => !!store.database,
    [store, store.database]
  );

  if (!isInitialized) {
    return (
      <div className="flex justify-center items-center w-screen h-screen overflow-hidden">
        <Loader className="animate-spin" />
      </div>
    );
  }

  return (
    <StoreProvider store={store}>
      <VisualizerUiProvider>
        {isBenchmarkTimingEnabled() && <BenchmarkTimingOverlay />}
        <div className="flex flex-col w-screen h-screen overflow-hidden">
          <Header />
          <div className="flex flex-row flex-1 [&>*]:h-[calc(100vh-64px)]">
            <AlgorithmSidebar />
            <main className="flex flex-col w-full min-w-0">
              <GraphRenderer className="relative flex-1 overflow-hidden" />
              <CodeOutputDrawer />
            </main>
            <SettingsSidebar />
          </div>
        </div>
        <ProductTour />
        <AiFrameHost />
        {isAiAssistAvailable() && <LeaveWorkspaceDialog />}
      </VisualizerUiProvider>
    </StoreProvider>
  );
});

export default Visualizer;
