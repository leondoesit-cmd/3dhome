/* SVG diagrams used by the planner reference guide. */

function diagram(kind) {
  var svg = {
    basic:
      '<g data-mark="1">' +
        '<path class="guide-face" d="M34 94V38H146"/>' +
        '<path class="guide-cl" d="M34 94V38H146"/>' +
      "</g>" +
      '<g data-mark="2">' +
        '<circle class="guide-node" cx="34" cy="94" r="5"/>' +
        '<circle class="guide-node" cx="34" cy="38" r="5"/>' +
        '<circle class="guide-node" cx="146" cy="38" r="5"/>' +
        '<text x="16" y="98">A</text><text x="16" y="42">B</text>' +
      "</g>" +
      '<g data-mark="4">' +
        '<path class="guide-dash" d="M34 38V16M146 38V16"/>' +
        '<path class="guide-accent" d="M34 16H50M130 16H146"/>' +
      '</g>' +
      '<g data-mark="3">' +
        '<rect class="guide-chip" x="52" y="6" width="76" height="20" rx="5"/>' +
        '<text class="guide-hud" x="90" y="20" text-anchor="middle">360 · 0°</text>' +
      '</g>',
    wall_types:
      '<g data-mark="1">' +
        '<path class="guide-face" d="M24 60H156"/>' +
        '<rect class="guide-chip" x="52" y="8" width="76" height="18" rx="4"/>' +
        '<text class="guide-hud" x="90" y="21" text-anchor="middle">ASSEMBLY</text>' +
      '</g>' +
      '<g data-mark="2">' +
        '<path class="guide-dash" d="M24 44H156M24 76H156"/>' +
        '<path class="guide-measure" d="M24 36H156M24 84H156"/>' +
        '<rect class="guide-chip" x="18" y="92" width="46" height="18" rx="4"/>' +
        '<text x="41" y="105" text-anchor="middle">FINISH</text>' +
        '<rect class="guide-chip" x="68" y="92" width="44" height="18" rx="4"/>' +
        '<text x="90" y="105" text-anchor="middle">CORE</text>' +
        '<rect class="guide-chip" x="116" y="92" width="46" height="18" rx="4"/>' +
        '<text x="139" y="105" text-anchor="middle">INSUL</text>' +
      '</g>' +
      '<g data-mark="3">' +
        '<path class="guide-cl" d="M24 60H156"/>' +
        '<circle class="guide-node on" cx="24" cy="60" r="5"/>' +
        '<circle class="guide-node on" cx="156" cy="60" r="5"/>' +
        '<rect class="guide-chip" x="56" y="32" width="68" height="18" rx="4"/>' +
        '<text class="guide-hud" x="90" y="45" text-anchor="middle">DATUM LINE</text>' +
      '</g>' +
      '<g data-mark="4">' +
        '<path class="guide-accent" d="M70 60L80 50M80 50L90 60M110 60L100 70M100 70L90 60"/>' +
        '<rect class="guide-chip" x="66" y="52" width="48" height="18" rx="4"/>' +
        '<text class="guide-hud" x="90" y="65" text-anchor="middle">FLIP ⇄</text>' +
      '</g>',
    precision:
      '<g data-mark="1">' +
        '<path class="guide-face" d="M24 78H156"/>' +
        '<path class="guide-cl" d="M24 78H156"/>' +
        '<path class="guide-measure" d="M90 78V36M24 44H156"/>' +
      "</g>" +
      '<g data-mark="2">' +
        '<rect class="guide-chip" x="42" y="8" width="96" height="22" rx="6"/>' +
        '<text x="90" y="23" text-anchor="middle">360  Tab  0°</text>' +
      "</g>" +
      '<g data-mark="3">' +
        '<circle class="guide-node on" cx="24" cy="78" r="5"/>' +
        '<text x="10" y="82">A</text>' +
      '</g>' +
      '<g data-mark="4">' +
        '<rect class="guide-chip" x="66" y="94" width="48" height="18" rx="4"/>' +
        '<text class="guide-hud" x="90" y="107" text-anchor="middle">FACE</text>' +
      '</g>',
    angle:
      '<g data-mark="1">' +
        '<path class="guide-dash" d="M28 96H152M28 96V20"/>' +
      '</g>' +
      '<g data-mark="2">' +
        '<path class="guide-face" d="M28 96L80 34L152 80"/>' +
        '<path class="guide-cl" d="M28 96L80 34L152 80"/>' +
        '<circle class="guide-node" cx="80" cy="34" r="5"/>' +
      "</g>" +
      '<g data-mark="3">' +
        '<path class="guide-arc" d="M50 82A32 32 0 0 1 66 56"/>' +
        '<rect class="guide-chip" x="52" y="66" width="30" height="18" rx="4"/>' +
        '<text x="67" y="79" text-anchor="middle">37°</text>' +
      '</g>' +
      '<g data-mark="4">' +
        '<rect class="guide-chip" x="56" y="8" width="48" height="18" rx="4"/>' +
        '<text class="guide-hud" x="80" y="21" text-anchor="middle">MITRE</text>' +
      '</g>',
    opening:
      '<g data-mark="1">' +
        '<path class="guide-face" d="M16 42H58M122 42H164"/>' +
        '<path class="guide-cl" d="M16 42H58M122 42H164"/>' +
        '<rect class="guide-chip" x="66" y="14" width="48" height="18" rx="4"/>' +
        '<text class="guide-hud" x="90" y="27" text-anchor="middle">SILL: 90</text>' +
      '</g>' +
      '<g data-mark="2">' +
        '<path class="guide-jamb" d="M58 26V58M122 26V58"/>' +
        '<path class="guide-dash" d="M90 26V58"/>' +
        '<rect class="guide-chip" x="68" y="70" width="44" height="18" rx="4"/>' +
        '<text class="guide-hud" x="90" y="83" text-anchor="middle">MULLION</text>' +
      '</g>' +
      '<g data-mark="3">' +
        '<path class="guide-accent" d="M58 42V98"/>' +
        '<path class="guide-arc" d="M58 98A36 36 0 0 0 94 62"/>' +
      '</g>' +
      '<g data-mark="4">' +
        '<path class="guide-bad" d="M90 42V98"/>' +
        '<rect class="guide-chip" x="81" y="88" width="18" height="18" rx="4"/>' +
        '<text class="guide-bad" x="90" y="101" text-anchor="middle">✕</text>' +
      '</g>',
    profiles:
      '<g data-mark="1">' +
        '<rect class="guide-chip" x="24" y="24" width="132" height="72" rx="4"/>' +
        '<path class="guide-face" d="M36 36H144V84H36Z"/>' +
        '<text class="guide-hud" x="90" y="18" text-anchor="middle">JAMB / HEAD</text>' +
      '</g>' +
      '<g data-mark="2">' +
        '<path class="guide-cl" d="M90 36V84M36 60H144"/>' +
        '<rect class="guide-chip" x="66" y="50" width="48" height="20" rx="4"/>' +
        '<text class="guide-hud" x="90" y="64" text-anchor="middle">MULL V/H</text>' +
      '</g>' +
      '<g data-mark="3">' +
        '<path class="guide-dash" d="M48 24V96M76 24V96M104 24V96M132 24V96"/>' +
        '<text class="guide-hud" x="90" y="108" text-anchor="middle">STUDS (60cm)</text>' +
      '</g>' +
      '<g data-mark="4">' +
        '<circle class="guide-node on" cx="36" cy="36" r="4"/>' +
        '<circle class="guide-node on" cx="144" cy="36" r="4"/>' +
        '<circle class="guide-node on" cx="144" cy="84" r="4"/>' +
        '<circle class="guide-node on" cx="36" cy="84" r="4"/>' +
      '</g>',
    sym:
      '<g data-mark="1">' +
        '<path class="guide-dash" d="M90 8V112"/>' +
      '</g>' +
      '<g data-mark="2">' +
        '<path class="guide-face" d="M22 96H68V34M158 96H112V34"/>' +
        '<path class="guide-cl" d="M22 96H68V34M158 96H112V34"/>' +
      '</g>' +
      '<g data-mark="3">' +
        '<path class="guide-accent" d="M38 72H72M108 72H142"/>' +
        '<rect class="guide-chip" x="72" y="62" width="36" height="20" rx="4"/>' +
        '<text x="90" y="76" text-anchor="middle">= L</text>' +
      '</g>' +
      '<g data-mark="4">' +
        '<circle class="guide-node" cx="68" cy="34" r="5"/>' +
        '<circle class="guide-node" cx="112" cy="34" r="5"/>' +
      '</g>',
    asym:
      '<g data-mark="1">' +
        '<circle class="guide-node on" cx="24" cy="96" r="5"/>' +
        '<rect class="guide-chip" x="4" y="102" width="40" height="16" rx="4"/>' +
        '<text class="guide-hud" x="24" y="114" text-anchor="middle">PIN</text>' +
      '</g>' +
      '<g data-mark="2">' +
        '<path class="guide-face" d="M24 96L58 34L104 64L156 22"/>' +
        '<path class="guide-cl" d="M24 96L58 34L104 64L156 22"/>' +
      '</g>' +
      '<g data-mark="3">' +
        '<rect class="guide-chip" x="48" y="76" width="28" height="18" rx="4"/>' +
        '<text x="62" y="89" text-anchor="middle">L₁</text>' +
        '<rect class="guide-chip" x="106" y="76" width="28" height="18" rx="4"/>' +
        '<text x="120" y="89" text-anchor="middle">∠₂</text>' +
      '</g>' +
      '<g data-mark="4">' +
        '<circle class="guide-node" cx="58" cy="34" r="5"/>' +
        '<circle class="guide-node" cx="104" cy="64" r="5"/>' +
      '</g>',
    quick_videos:
      '<g data-mark="1">' +
        '<ellipse cx="90" cy="60" rx="64" ry="28" class="guide-dash"/>' +
        '<circle class="guide-node" cx="26" cy="60" r="4"/>' +
        '<circle class="guide-node" cx="90" cy="32" r="4"/>' +
        '<circle class="guide-node" cx="154" cy="60" r="4"/>' +
        '<circle class="guide-node on" cx="90" cy="88" r="5"/>' +
        '<rect class="guide-chip" x="52" y="6" width="76" height="18" rx="4"/>' +
        '<text class="guide-hud" x="90" y="19" text-anchor="middle">360° ORBIT</text>' +
      '</g>' +
      '<g data-mark="2">' +
        '<rect class="guide-chip" x="18" y="44" width="30" height="22" rx="3"/>' +
        '<rect class="guide-chip" x="54" y="44" width="30" height="22" rx="3"/>' +
        '<rect class="guide-chip" x="90" y="44" width="30" height="22" rx="3"/>' +
        '<rect class="guide-chip" x="126" y="44" width="30" height="22" rx="3"/>' +
        '<text x="33" y="58" text-anchor="middle">#1</text>' +
        '<text x="69" y="58" text-anchor="middle">#2</text>' +
        '<text x="105" y="58" text-anchor="middle">#3</text>' +
        '<text x="141" y="58" text-anchor="middle">#4</text>' +
      '</g>' +
      '<g data-mark="3">' +
        '<path class="guide-accent" d="M34 82C48 74 60 86 74 80C88 74 100 86 114 80C128 74 140 86 154 80"/>' +
        '<rect class="guide-chip" x="46" y="94" width="88" height="18" rx="4"/>' +
        '<text class="guide-hud" x="90" y="107" text-anchor="middle">CROSSFADE / FPS</text>' +
      '</g>' +
      '<g data-mark="4">' +
        '<path class="guide-accent" d="M84 56L98 65L84 74Z"/>' +
        '<rect class="guide-chip" x="114" y="10" width="58" height="18" rx="4"/>' +
        '<text class="guide-hud" x="143" y="23" text-anchor="middle">WEBM/MP4</text>' +
      '</g>',
  };
  return '<svg viewBox="0 0 180 120" role="img" aria-hidden="true">' + (svg[kind] || "") + "</svg>";
}

export { diagram };
