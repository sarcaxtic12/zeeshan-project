import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ChatCitation, ScreenContextSnapshot } from '@meridian/shared';

type CitationHandler = (citation: ChatCitation) => void;

export interface ScreenContextValue {
  screenContext: ScreenContextSnapshot;
  setScreenContext: React.Dispatch<React.SetStateAction<ScreenContextSnapshot>>;
  updateScreenContext: (patch: Partial<ScreenContextSnapshot>) => void;
  chatOpen: boolean;
  setChatOpen: React.Dispatch<React.SetStateAction<boolean>>;
  navigateCitation: (citation: ChatCitation) => void;
  registerCitationHandler: (handler: CitationHandler) => () => void;
  activeCitation: ChatCitation | null;
  clearActiveCitation: () => void;
}

const DEFAULT_CONTEXT: ScreenContextSnapshot = {
  route: '/',
  primaryCurrency: 'CAD',
  contextChipLabel: 'Personal Command Center',
};

const ScreenContext = createContext<ScreenContextValue | null>(null);

export const ScreenContextProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [screenContext, setScreenContext] =
    useState<ScreenContextSnapshot>(DEFAULT_CONTEXT);
  const [chatOpen, setChatOpen] = useState(false);
  const [activeCitation, setActiveCitation] = useState<ChatCitation | null>(
    null,
  );
  const handlersRef = useRef<Set<CitationHandler>>(new Set());

  const updateScreenContext = useCallback(
    (patch: Partial<ScreenContextSnapshot>) => {
      setScreenContext((prev) => {
        const nextRoute = patch.route ?? prev.route;
        const routeDefaultChip =
          patch.contextChipLabel === undefined &&
          patch.route !== undefined &&
          patch.route !== prev.route &&
          nextRoute.startsWith('/admin')
            ? 'Admin Console · Waitlist & Activity Logs'
            : undefined;
        return {
          ...prev,
          ...patch,
          ...(routeDefaultChip ? { contextChipLabel: routeDefaultChip } : {}),
        };
      });
    },
    [],
  );

  const registerCitationHandler = useCallback((handler: CitationHandler) => {
    handlersRef.current.add(handler);
    return () => {
      handlersRef.current.delete(handler);
    };
  }, []);

  const navigateCitation = useCallback((citation: ChatCitation) => {
    setActiveCitation(citation);
    for (const handler of handlersRef.current) {
      try {
        handler(citation);
      } catch {
        // ignore handler errors
      }
    }
  }, []);

  const clearActiveCitation = useCallback(() => {
    setActiveCitation(null);
  }, []);

  const value = useMemo<ScreenContextValue>(
    () => ({
      screenContext,
      setScreenContext,
      updateScreenContext,
      chatOpen,
      setChatOpen,
      navigateCitation,
      registerCitationHandler,
      activeCitation,
      clearActiveCitation,
    }),
    [
      screenContext,
      updateScreenContext,
      chatOpen,
      navigateCitation,
      registerCitationHandler,
      activeCitation,
      clearActiveCitation,
    ],
  );

  return (
    <ScreenContext.Provider value={value}>{children}</ScreenContext.Provider>
  );
};

export function useScreenContext(): ScreenContextValue {
  const ctx = useContext(ScreenContext);
  if (!ctx) {
    throw new Error(
      'useScreenContext must be used inside a ScreenContextProvider',
    );
  }
  return ctx;
}
