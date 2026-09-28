/** 羊のドット風SVG */

export type SheepLook = 'fluffy' | 'shorn' | 'lamb';

export function sheepSvg(look: SheepLook): string {
  if (look === 'shorn') {
    return `<svg viewBox="0 0 64 56" class="sheep-svg" aria-hidden="true" shape-rendering="crispEdges">
      <rect x="14" y="40" width="5" height="12" fill="#3b2f2f"/><rect x="40" y="40" width="5" height="12" fill="#3b2f2f"/>
      <rect x="24" y="42" width="5" height="10" fill="#3b2f2f"/><rect x="33" y="42" width="5" height="10" fill="#3b2f2f"/>
      <rect x="10" y="24" width="40" height="20" rx="8" fill="#f6d9c8" stroke="#c99a86" stroke-width="2"/>
      <rect x="44" y="16" width="16" height="16" rx="5" fill="#3b2f2f"/>
      <rect x="52" y="21" width="3" height="3" fill="#fff"/>
      <rect x="42" y="16" width="6" height="4" rx="2" fill="#3b2f2f"/>
    </svg>`;
  }
  const scale = look === 'lamb' ? ' class="sheep-svg lamb"' : ' class="sheep-svg"';
  return `<svg viewBox="0 0 64 56"${scale} aria-hidden="true" shape-rendering="crispEdges">
    <rect x="14" y="40" width="5" height="12" fill="#3b2f2f"/><rect x="40" y="40" width="5" height="12" fill="#3b2f2f"/>
    <rect x="24" y="42" width="5" height="10" fill="#3b2f2f"/><rect x="33" y="42" width="5" height="10" fill="#3b2f2f"/>
    <g class="fleece" fill="#fffdf6" stroke="#d9d2c0" stroke-width="2">
      <circle cx="16" cy="30" r="10"/><circle cx="28" cy="22" r="11"/><circle cx="40" cy="24" r="10"/>
      <circle cx="22" cy="38" r="9"/><circle cx="36" cy="37" r="10"/><circle cx="46" cy="32" r="8"/>
    </g>
    <rect x="46" y="18" width="15" height="16" rx="5" fill="#3b2f2f"/>
    <rect x="53" y="23" width="3" height="3" fill="#fff"/>
    <rect x="43" y="17" width="7" height="5" rx="2" fill="#3b2f2f"/>
  </svg>`;
}
