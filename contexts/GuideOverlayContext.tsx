import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';

interface GuideOverlayContextValue {
  isGuideActive: boolean;
  toggleGuide: () => void;
  openGuide: () => void;
  closeGuide: () => void;
}

const GuideOverlayContext = createContext<GuideOverlayContextValue | null>(null);

export const GuideOverlayProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isGuideActive, setIsGuideActive] = useState(false);

  const toggleGuide = useCallback(() => setIsGuideActive((v) => !v), []);
  const openGuide = useCallback(() => setIsGuideActive(true), []);
  const closeGuide = useCallback(() => setIsGuideActive(false), []);

  // Close cleanly on Escape key
  useEffect(() => {
    if (!isGuideActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsGuideActive(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isGuideActive]);

  return (
    <GuideOverlayContext.Provider value={{ isGuideActive, toggleGuide, openGuide, closeGuide }}>
      {children}
    </GuideOverlayContext.Provider>
  );
};

export const useGuideOverlay = (): GuideOverlayContextValue => {
  const ctx = useContext(GuideOverlayContext);
  if (!ctx) {
    return {
      isGuideActive: false,
      toggleGuide: () => {},
      openGuide: () => {},
      closeGuide: () => {},
    };
  }
  return ctx;
};
