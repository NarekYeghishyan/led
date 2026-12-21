/** Brand logo of the templates (components/home/art.ts BRAND_LOGOS) or the name as a word mark. */
import { BRAND_LOGOS } from '../home/art';

/** Official logo files of brands the design has no drawing for (web/public/brand-logos, from the makers' sites). [file, white logo] */
export const IMG_LOGOS: Record<string, [string, boolean]> = {
  lanberg: ['lanberg.svg', false], orico: ['orico.png', false], patriot: ['patriot.png', true], genesis: ['genesis.svg', true],
  sven: ['sven.svg', true], crownmicro: ['crownmicro.png', false], ugreen: ['ugreen.svg', true], thermaltake: ['thermaltake.png', true],
};

export function BrandLogo({ name }: { name: string }) {
  const g = BRAND_LOGOS[name.toLowerCase()];
  const im = IMG_LOGOS[name.toLowerCase()];
  if (!g && im) return <span className="br-lg br-im"><img src={`/brand-logos/${im[0]}`} alt={name} className={im[1] ? 'w' : undefined} /></span>;
  return g
    ? <span className="br-lg" style={{ ['--bc' as string]: g[0] }} dangerouslySetInnerHTML={{ __html: g[1] }} />
    : <span className="br-lg br-wm" style={{ ['--bc' as string]: '#1468DC' }}>{name}</span>;
}
