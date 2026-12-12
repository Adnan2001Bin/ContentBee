import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { mockControls } from "@contentbee/shared/platforms/mock/adapter";
import { resetDb } from "@/mocks/state";
import { registry } from "@contentbee/shared/platforms/registry";
import { useScenario } from "@/mocks/scenario";

// Every test starts from the demo fixtures, with no fake network delay.
beforeEach(() => {
  localStorage.clear();
  resetDb();
  mockControls.reset();
  registry.resetAdapters();
  useScenario.setState({ forced: "default", delay: [0, 0], slowVideo: false });
});

afterEach(() => cleanup());
