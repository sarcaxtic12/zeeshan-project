import React from 'react';
import { useGlassQualityTier } from './qualityTier';

/**
 * Mounted once at the application root.
 * Declares calibrated SVG optical filters for Liquid Glass surfaces:
 *  - #lg-refract-subtle: subtle edge displacement for ultra-tier glass rims & orbs
 *  - #lg-goo-droplet: clean alpha-threshold metaball merge for liquid pill droplets
 *  - #lg-specular-rim: crisp Fresnel-style specular rim lighting sheen
 *
 * Never apply displacement filters to interior data charts or numeric tables;
 * use only on perimeter glass rims, orbs, and sliding droplet indicators.
 */
export const GlassFilterDefs: React.FC = () => {
  const { effectiveTier } = useGlassQualityTier();
  const displacementScale = effectiveTier === 'ultra' ? 3.5 : 0;

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-testid="glass-filter-defs"
      data-quality-tier={effectiveTier}
      style={{
        position: 'fixed',
        width: 0,
        height: 0,
        pointerEvents: 'none',
        overflow: 'hidden',
      }}
    >
      <defs>
        {/* Subtle Liquid Glass edge refraction */}
        <filter
          id="lg-refract-subtle"
          x="-6%"
          y="-6%"
          width="112%"
          height="112%"
          colorInterpolationFilters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.014 0.022"
            numOctaves={2}
            seed={7}
            result="softNoise"
          />
          <feGaussianBlur
            in="softNoise"
            stdDeviation="1.4"
            result="smoothField"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="smoothField"
            scale={displacementScale}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>

        {/* Clean metaball liquid droplet merge filter */}
        <filter
          id="lg-goo-droplet"
          x="-15%"
          y="-15%"
          width="130%"
          height="130%"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blur" />
          <feColorMatrix
            in="blur"
            type="matrix"
            values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7"
            result="goo"
          />
          <feComposite in="SourceGraphic" in2="goo" operator="atop" />
        </filter>

        {/* Crisp Fresnel specular rim sheen */}
        <filter
          id="lg-specular-rim"
          x="-8%"
          y="-8%"
          width="116%"
          height="116%"
          colorInterpolationFilters="sRGB"
        >
          <feGaussianBlur in="SourceAlpha" stdDeviation="2.5" result="edgeBlur" />
          <feSpecularLighting
            in="edgeBlur"
            surfaceScale={2}
            specularConstant={0.85}
            specularExponent={28}
            lightingColor="#ffffff"
            result="specOut"
          >
            <fePointLight x={180} y={-80} z={220} />
          </feSpecularLighting>
          <feComposite
            in="specOut"
            in2="SourceAlpha"
            operator="in"
            result="specClipped"
          />
          <feComposite
            in="SourceGraphic"
            in2="specClipped"
            operator="arithmetic"
            k1={0}
            k2={1}
            k3={0.45}
            k4={0}
          />
        </filter>
      </defs>
    </svg>
  );
};
