import { createContext } from "react";

export const ReadingMode = createContext<{
  readonly showTools: boolean;
  readonly setShowTools: (enabled: boolean) => void;
} | null>(null);
