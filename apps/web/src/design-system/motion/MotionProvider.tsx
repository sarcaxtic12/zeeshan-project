import React from 'react';
import { LazyMotion, MotionConfig, domDrag } from 'motion/react';

export interface MotionProviderProps {
  children: React.ReactNode;
}

/**
 * Application-wide Motion runtime provider.
 * Synchronously provides `domDrag` in strict mode (avoiding cold-boot async
 * feature loading races) and respects user reduced-motion preferences.
 */
export const MotionProvider: React.FC<MotionProviderProps> = ({ children }) => {
  return (
    <LazyMotion features={domDrag} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
};

MotionProvider.displayName = 'MotionProvider';
