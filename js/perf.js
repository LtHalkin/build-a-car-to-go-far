// Renderer-level speed-ups that don't change how the game looks.
import * as THREE from 'three';

// Soft shadows with 4 shadow-map reads per pixel instead of 17.
// Each read is a hardware-filtered (bilinear) comparison, so four of them half a texel apart
// cover the same 3×3-texel footprint with a smooth tent falloff: shadow edges stay soft, and
// the per-pixel shadow cost, which was a large share of each frame, drops to about a quarter.
{
  const src = THREE.ShaderChunk.shadowmap_pars_fragment;
  const start = src.indexOf('#if defined( SHADOWMAP_TYPE_PCF )');
  const end = src.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )', start);
  if (start >= 0 && end > start) {
    THREE.ShaderChunk.shadowmap_pars_fragment = src.slice(0, start) + `#if defined( SHADOWMAP_TYPE_PCF )
			vec2 so = ( vec2( 0.5 ) / shadowMapSize ) * shadowRadius;
			shadow = 0.25 * (
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( -so.x, -so.y ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( so.x, -so.y ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( -so.x, so.y ), shadowCoord.z ) +
				texture2DCompare( shadowMap, shadowCoord.xy + vec2( so.x, so.y ), shadowCoord.z ) );
		` + src.slice(end);
  }
}
