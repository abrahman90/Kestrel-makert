import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Link2,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { ALL_DRAWING_TOOLS } from '../../data/drawingToolsCatalog';
import {
  DrawableToolId,
  DrawingDiagramKind,
  getDrawingToolDoc,
  searchDrawingToolDocs,
} from '../../utils/drawingToolDocs';

export interface DrawingToolHelpModalProps {
  toolId: DrawableToolId | null;
  isFavorite: boolean;
  onClose: () => void;
  onSelectToolId: (toolId: DrawableToolId) => void;
  onUseTool: (toolId: DrawableToolId) => void;
  onToggleFavorite: (toolId: DrawableToolId) => void;
}

interface SampleCandle {
  x: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

const SAMPLE_CANDLES: SampleCandle[] = [
  { x: 112, o: 162, h: 152, l: 176, c: 171 },
  { x: 126, o: 171, h: 164, l: 186, c: 182 },
  { x: 140, o: 182, h: 176, l: 198, c: 192 },
  { x: 154, o: 192, h: 186, l: 210, c: 204 },
  { x: 168, o: 204, h: 198, l: 218, c: 212 },
  { x: 182, o: 212, h: 186, l: 215, c: 190 },
  { x: 196, o: 190, h: 154, l: 194, c: 160 },
  { x: 210, o: 160, h: 144, l: 168, c: 149 },
  { x: 224, o: 149, h: 138, l: 162, c: 156 },
  { x: 238, o: 156, h: 148, l: 170, c: 166 },
  { x: 252, o: 166, h: 154, l: 174, c: 158 },
  { x: 266, o: 158, h: 140, l: 163, c: 144 },
  { x: 280, o: 144, h: 132, l: 152, c: 136 },
  { x: 294, o: 136, h: 124, l: 144, c: 129 },
  { x: 308, o: 129, h: 118, l: 139, c: 134 },
  { x: 322, o: 134, h: 126, l: 146, c: 142 },
  { x: 336, o: 142, h: 132, l: 158, c: 151 },
  { x: 350, o: 151, h: 130, l: 156, c: 133 },
  { x: 364, o: 133, h: 116, l: 138, c: 120 },
  { x: 378, o: 120, h: 108, l: 126, c: 112 },
  { x: 392, o: 112, h: 98, l: 118, c: 103 },
  { x: 406, o: 103, h: 92, l: 114, c: 108 },
  { x: 420, o: 108, h: 96, l: 120, c: 116 },
  { x: 434, o: 116, h: 102, l: 122, c: 104 },
  { x: 448, o: 104, h: 84, l: 109, c: 88 },
  { x: 462, o: 88, h: 74, l: 94, c: 79 },
];

function ToolDiagramOverlay({ kind }: { kind: DrawingDiagramKind }) {
  switch (kind) {
    case 'ray':
      return (
        <g>
          <line x1="182" y1="212" x2="528" y2="38" stroke="#2962FF" strokeWidth="1.8" />
          <circle cx="182" cy="212" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="336" cy="135" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
        </g>
      );
    case 'trendline':
      return (
        <g>
          <line x1="182" y1="212" x2="434" y2="122" stroke="#2962FF" strokeWidth="1.8" />
          <circle cx="182" cy="212" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="434" cy="122" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
        </g>
      );
    case 'extended_line':
      return (
        <g>
          <line x1="92" y1="244" x2="528" y2="54" stroke="#2962FF" strokeWidth="1.8" />
          <circle cx="182" cy="205" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="350" cy="131" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
        </g>
      );
    case 'info_line':
      return (
        <g>
          <line x1="182" y1="212" x2="448" y2="88" stroke="#2962FF" strokeWidth="1.8" />
          <circle cx="182" cy="212" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="448" cy="88" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <rect x="268" y="102" width="114" height="36" rx="4" fill="#2962FF" fillOpacity="0.12" stroke="#2962FF" strokeWidth="1" />
          <text x="276" y="117" fontSize="8.5" fontFamily="monospace" fill="#1E3A8A" fontWeight="700">
            +28.40 (+13.4%)
          </text>
          <text x="276" y="130" fontSize="8" fontFamily="monospace" fill="#334155">
            19 bars · 25°
          </text>
        </g>
      );
    case 'trend_angle':
      return (
        <g>
          <line x1="182" y1="212" x2="360" y2="212" stroke="#94A3B8" strokeWidth="1.1" strokeDasharray="3 3" />
          <line x1="182" y1="212" x2="420" y2="96" stroke="#2962FF" strokeWidth="1.8" />
          <path d="M 228 212 A 46 46 0 0 0 223 192" fill="none" stroke="#2962FF" strokeWidth="1.3" />
          <text x="234" y="205" fontSize="9" fontFamily="monospace" fill="#2962FF" fontWeight="700">
            26°
          </text>
          <circle cx="182" cy="212" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="420" cy="96" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
        </g>
      );
    case 'horizontal':
      return (
        <g>
          <line x1="92" y1="120" x2="528" y2="120" stroke="#2962FF" strokeWidth="1.8" />
          <circle cx="308" cy="120" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <rect x="528" y="111" width="38" height="17" rx="2" fill="#2962FF" />
          <text x="532" y="122" fontSize="8" fontFamily="monospace" fill="#FFFFFF" fontWeight="600">
            232.50
          </text>
        </g>
      );
    case 'horizontal_ray':
      return (
        <g>
          <line x1="210" y1="144" x2="528" y2="144" stroke="#2962FF" strokeWidth="1.8" />
          <circle cx="210" cy="144" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <rect x="528" y="135" width="38" height="17" rx="2" fill="#2962FF" />
          <text x="532" y="146" fontSize="8" fontFamily="monospace" fill="#FFFFFF" fontWeight="600">
            228.10
          </text>
        </g>
      );
    case 'vertical':
      return (
        <g>
          <line x1="308" y1="42" x2="308" y2="236" stroke="#2962FF" strokeWidth="1.8" />
          <circle cx="308" cy="136" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
        </g>
      );
    case 'cross_line':
      return (
        <g>
          <line x1="92" y1="149" x2="528" y2="149" stroke="#2962FF" strokeWidth="1.6" />
          <line x1="210" y1="42" x2="210" y2="236" stroke="#2962FF" strokeWidth="1.6" />
          <circle cx="210" cy="149" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
        </g>
      );
    case 'channel':
      return (
        <g>
          <polygon points="182,214 462,102 462,58 182,170" fill="#2962FF" fillOpacity="0.1" />
          <line x1="182" y1="214" x2="462" y2="102" stroke="#2962FF" strokeWidth="1.6" />
          <line x1="182" y1="170" x2="462" y2="58" stroke="#2962FF" strokeWidth="1.6" />
          <line x1="182" y1="192" x2="462" y2="80" stroke="#2962FF" strokeWidth="1" strokeDasharray="4 3" />
          <circle cx="182" cy="214" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="462" cy="102" r="3.5" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
        </g>
      );
    case 'pitchfork':
      return (
        <g>
          <line x1="182" y1="212" x2="480" y2="82" stroke="#2962FF" strokeWidth="1.6" />
          <line x1="210" y1="144" x2="480" y2="46" stroke="#089981" strokeWidth="1.3" />
          <line x1="238" y1="170" x2="480" y2="118" stroke="#F23645" strokeWidth="1.3" />
          <line x1="210" y1="144" x2="238" y2="170" stroke="#94A3B8" strokeWidth="1" strokeDasharray="3 2" />
          <circle cx="182" cy="212" r="3" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="210" cy="144" r="3" fill="#FFFFFF" stroke="#089981" strokeWidth="1.5" />
          <circle cx="238" cy="170" r="3" fill="#FFFFFF" stroke="#F23645" strokeWidth="1.5" />
        </g>
      );
    case 'fib_retracement':
    case 'fib_extension':
      return (
        <g>
          <rect x="182" y="88" width="290" height="32" fill="#F23645" fillOpacity="0.09" />
          <rect x="182" y="120" width="290" height="30" fill="#089981" fillOpacity="0.09" />
          <rect x="182" y="150" width="290" height="32" fill="#2962FF" fillOpacity="0.1" />
          {[
            { y: 88, label: '0.000', color: '#64748B' },
            { y: 120, label: '0.382', color: '#F0B90B' },
            { y: 150, label: '0.618', color: '#2962FF' },
            { y: 182, label: '0.786', color: '#089981' },
            { y: 212, label: '1.000', color: '#64748B' },
          ].map((lvl) => (
            <g key={lvl.label}>
              <line x1="182" y1={lvl.y} x2="472" y2={lvl.y} stroke={lvl.color} strokeWidth="1.1" />
              <text x="150" y={lvl.y + 3} fontSize="8" fontFamily="monospace" fill={lvl.color}>
                {lvl.label}
              </text>
            </g>
          ))}
          <line x1="182" y1="212" x2="392" y2="88" stroke="#64748B" strokeWidth="1" strokeDasharray="3 3" />
        </g>
      );
    case 'gann':
      return (
        <g>
          <rect x="182" y="86" width="260" height="126" fill="#2962FF" fillOpacity="0.06" stroke="#2962FF" strokeWidth="1.2" />
          <line x1="182" y1="149" x2="442" y2="149" stroke="#2962FF" strokeWidth="1" strokeDasharray="3 2" />
          <line x1="312" y1="86" x2="312" y2="212" stroke="#2962FF" strokeWidth="1" strokeDasharray="3 2" />
          <line x1="182" y1="212" x2="442" y2="86" stroke="#F0B90B" strokeWidth="1.3" />
          <line x1="182" y1="86" x2="442" y2="212" stroke="#AB47BC" strokeWidth="1.1" />
        </g>
      );
    case 'long_position':
      return (
        <g>
          <rect x="260" y="76" width="175" height="68" fill="#089981" fillOpacity="0.22" stroke="#089981" strokeWidth="1.2" />
          <rect x="260" y="144" width="175" height="34" fill="#F23645" fillOpacity="0.22" stroke="#F23645" strokeWidth="1.2" />
          <line x1="260" y1="144" x2="435" y2="144" stroke="#475569" strokeWidth="1.2" />
          <rect x="305" y="136" width="84" height="16" rx="3" fill="#1E293B" />
          <text x="313" y="147" fontSize="8" fontFamily="monospace" fill="#FFFFFF" fontWeight="700">
            R:R 2.00 · Long
          </text>
        </g>
      );
    case 'short_position':
      return (
        <g>
          <rect x="260" y="88" width="175" height="34" fill="#F23645" fillOpacity="0.22" stroke="#F23645" strokeWidth="1.2" />
          <rect x="260" y="122" width="175" height="68" fill="#089981" fillOpacity="0.22" stroke="#089981" strokeWidth="1.2" />
          <line x1="260" y1="122" x2="435" y2="122" stroke="#475569" strokeWidth="1.2" />
          <rect x="304" y="114" width="88" height="16" rx="3" fill="#1E293B" />
          <text x="311" y="125" fontSize="8" fontFamily="monospace" fill="#FFFFFF" fontWeight="700">
            R:R 2.00 · Short
          </text>
        </g>
      );
    case 'measure':
      return (
        <g>
          <rect x="210" y="96" width="182" height="96" fill="#2962FF" fillOpacity="0.14" stroke="#2962FF" strokeWidth="1.2" />
          <line x1="210" y1="144" x2="392" y2="144" stroke="#2962FF" strokeWidth="1" strokeDasharray="3 2" />
          <line x1="301" y1="96" x2="301" y2="192" stroke="#2962FF" strokeWidth="1" strokeDasharray="3 2" />
          <rect x="250" y="70" width="102" height="22" rx="4" fill="#2962FF" />
          <text x="258" y="84" fontSize="8" fontFamily="monospace" fill="#FFFFFF" fontWeight="700">
            +14.20 (+6.4%) · 13b
          </text>
        </g>
      );
    case 'volume_profile':
      return (
        <g>
          <rect x="210" y="72" width="196" height="140" fill="#2962FF" fillOpacity="0.05" stroke="#94A3B8" strokeWidth="1" strokeDasharray="3 3" />
          {[32, 54, 78, 118, 92, 64, 48, 70, 42, 26].map((w, i) => (
            <rect
              key={i}
              x="210"
              y={80 + i * 12}
              width={w}
              height="9"
              fill={i === 3 ? '#F23645' : '#2962FF'}
              fillOpacity={i === 3 ? 0.65 : 0.35}
            />
          ))}
          <line x1="210" y1="120" x2="490" y2="120" stroke="#F23645" strokeWidth="1.5" strokeDasharray="4 2" />
        </g>
      );
    case 'vwap':
      return (
        <g>
          <path
            d="M 182 210 Q 250 172, 310 148 T 462 96"
            fill="none"
            stroke="#F0B90B"
            strokeWidth="2.2"
          />
          <circle cx="182" cy="210" r="3.5" fill="#FFFFFF" stroke="#F0B90B" strokeWidth="1.6" />
        </g>
      );
    case 'rectangle':
      return (
        <g>
          <rect x="176" y="182" width="332" height="32" fill="#2962FF" fillOpacity="0.16" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="176" cy="182" r="3.2" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="508" cy="214" r="3.2" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
        </g>
      );
    case 'circle':
      return (
        <g>
          <circle cx="308" cy="138" r="46" fill="#2962FF" fillOpacity="0.12" stroke="#2962FF" strokeWidth="1.6" />
          <circle cx="308" cy="138" r="3" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
        </g>
      );
    case 'triangle':
      return (
        <g>
          <polygon points="182,212 310,118 434,122" fill="#2962FF" fillOpacity="0.14" stroke="#2962FF" strokeWidth="1.6" />
          <circle cx="182" cy="212" r="3" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="310" cy="118" r="3" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="434" cy="122" r="3" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.5" />
        </g>
      );
    case 'brush':
      return (
        <path
          d="M 186 206 C 216 142, 242 184, 286 130 C 318 112, 344 162, 396 100 C 424 78, 444 96, 474 72"
          fill="none"
          stroke="#F0B90B"
          strokeWidth="3"
          strokeLinecap="round"
        />
      );
    case 'arrow':
      return (
        <g>
          <line x1="210" y1="168" x2="386" y2="102" stroke="#2962FF" strokeWidth="2.2" />
          <polygon points="392,100 378,99 383,110" fill="#2962FF" />
        </g>
      );
    case 'path':
      return (
        <g>
          <polyline
            points="182,212 224,144 252,168 308,120 336,151 392,98 420,116 462,74"
            fill="none"
            stroke="#2962FF"
            strokeWidth="1.8"
          />
          {[
            [182, 212],
            [224, 144],
            [252, 168],
            [308, 120],
            [336, 151],
            [392, 98],
          ].map(([cx, cy], idx) => (
            <circle key={idx} cx={cx} cy={cy} r="2.8" fill="#FFFFFF" stroke="#2962FF" strokeWidth="1.4" />
          ))}
        </g>
      );
    case 'callout':
      return (
        <g>
          <line x1="196" y1="160" x2="256" y2="112" stroke="#2962FF" strokeWidth="1.5" />
          <circle cx="196" cy="160" r="3" fill="#2962FF" />
          <rect x="254" y="92" width="112" height="24" rx="4" fill="#2962FF" />
          <text x="264" y="107" fontSize="9" fontFamily="sans-serif" fill="#FFFFFF" fontWeight="600">
            Breakout candle
          </text>
        </g>
      );
    case 'text':
    default:
      return (
        <g>
          <rect x="242" y="88" width="136" height="26" rx="4" fill="#1E293B" fillOpacity="0.9" />
          <text x="252" y="105" fontSize="9.5" fontFamily="sans-serif" fill="#FFFFFF" fontWeight="600">
            Key structure shift
          </text>
        </g>
      );
  }
}

export function DrawingToolHelpModal({
  toolId,
  isFavorite,
  onClose,
  onSelectToolId,
  onUseTool,
  onToggleFavorite,
}: DrawingToolHelpModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const doc = useMemo(() => (toolId ? getDrawingToolDoc(toolId) : null), [toolId]);
  const searchResults = useMemo(() => searchDrawingToolDocs(searchQuery).slice(0, 10), [searchQuery]);

  useEffect(() => {
    if (!toolId) return;
    setSearchQuery('');
    setSearchOpen(false);
    setCopiedLink(false);
  }, [toolId]);

  useEffect(() => {
    if (!toolId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (searchOpen) {
          setSearchOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toolId, searchOpen, onClose]);

  if (!toolId || !doc) return null;

  const activeToolDef = ALL_DRAWING_TOOLS.find((t) => t.id === doc.id);
  const ActiveIcon = activeToolDef?.icon;

  const handleCopyLink = () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}#drawing-help=${doc.id}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(shareUrl).catch(() => {});
    }
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${doc.title} help`}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-3 sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-[780px] max-h-[88vh] flex flex-col rounded-2xl bg-[#0D1017] border border-[#242936] text-[#E2E8F0] shadow-[0_24px_80px_rgba(0,0,0,0.75)] overflow-hidden">
        {/* Top Bar with Search Input & Close Button (matching TradingView Knowledge Base) */}
        <div className="px-6 sm:px-9 pt-6 pb-4 flex items-center gap-3 border-b border-[#1C212E] shrink-0">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#787B86] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="Just start typing..."
              aria-label="Search drawing tool documentation"
              className="w-full h-11 pl-10 pr-9 rounded-xl bg-[#0B0E14] border border-[#2B313F] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#2962FF] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchQuery('');
                  searchInputRef.current?.focus();
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-[#787B86] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Instant Search Dropdown */}
            {searchOpen && (searchQuery.trim().length > 0 || searchResults.length > 0) && (
              <div
                onMouseDown={(e) => e.stopPropagation()}
                className="absolute left-0 right-0 top-[calc(100%+6px)] max-h-72 overflow-y-auto rounded-xl bg-[#131722] border border-[#2B313F] shadow-2xl z-30 py-1.5"
              >
                {searchResults.length === 0 ? (
                  <div className="px-4 py-3 text-xs text-[#787B86]">
                    No drawing tool matched &ldquo;{searchQuery}&rdquo;.
                  </div>
                ) : (
                  searchResults.map((tool) => {
                    const ToolIcon = tool.icon;
                    const active = tool.id === doc.id;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => {
                          onSelectToolId(tool.id);
                          setSearchOpen(false);
                          setSearchQuery('');
                        }}
                        className={`w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left text-xs transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#2962FF]/20 text-white font-medium'
                            : 'text-[#D1D4DC] hover:bg-white/5'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <ToolIcon className="w-4 h-4 shrink-0 text-[#94A3B8]" />
                          <span className="truncate">{tool.name} drawing tool</span>
                        </span>
                        <span className="flex items-center gap-2 shrink-0">
                          {tool.shortcut && (
                            <kbd className="px-1.5 py-0.5 rounded bg-[#0B0E14] border border-[#2B313F] text-[10px] font-mono text-[#94A3B8]">
                              {tool.shortcut}
                            </kbd>
                          )}
                          <ChevronRight className="w-3.5 h-3.5 text-[#64748B]" />
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            aria-label="Close Knowledge Base"
            onClick={onClose}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[#94A3B8] hover:text-white hover:bg-white/8 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Article Content */}
        <div
          className="flex-1 overflow-y-auto px-6 sm:px-9 py-6 space-y-6"
          onMouseDown={() => {
            if (searchOpen) setSearchOpen(false);
          }}
        >
          {/* Breadcrumbs */}
          <nav aria-label="Breadcrumb" className="flex items-center flex-wrap gap-2 text-xs text-[#8A94A6]">
            <span>Knowledge base</span>
            <span className="text-[#4B5563]">/</span>
            <span>{doc.categoryLabel}</span>
            <span className="text-[#4B5563]">/</span>
            <span className="text-[#64748B]">{doc.title}</span>
          </nav>

          {/* Title Row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {ActiveIcon && (
                <div className="w-9 h-9 rounded-lg bg-[#161B26] border border-[#2B313F] flex items-center justify-center text-[#2962FF] shrink-0">
                  <ActiveIcon className="w-5 h-5" />
                </div>
              )}
              <h2 className="text-2xl sm:text-[26px] font-bold tracking-tight text-white">
                {doc.title}
              </h2>
              <button
                type="button"
                aria-label="Copy link to this guide"
                onClick={handleCopyLink}
                className="p-1.5 rounded-lg text-[#787B86] hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
              >
                {copiedLink ? (
                  <Check className="w-4 h-4 text-[#089981]" />
                ) : (
                  <Link2 className="w-4 h-4" />
                )}
              </button>
              {doc.shortcut && (
                <kbd className="px-2 py-0.5 rounded-md bg-[#161B26] border border-[#2B313F] text-[11px] font-mono text-[#CBD5E1]">
                  {doc.shortcut}
                </kbd>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onToggleFavorite(doc.id)}
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  isFavorite
                    ? 'bg-[#F0B90B]/15 border-[#F0B90B]/40 text-[#F0B90B]'
                    : 'bg-[#161B26] border-[#2B313F] text-[#CBD5E1] hover:border-[#475569] hover:text-white'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
                <span>{isFavorite ? 'In Favorites' : 'Add to Favorites'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onUseTool(doc.id);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#2962FF] hover:bg-[#1E53E5] text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Use {doc.name}</span>
              </button>
            </div>
          </div>

          {/* Application Section */}
          <section className="space-y-2.5">
            <h3 className="text-[17px] font-semibold text-white">Application</h3>
            {doc.application.map((paragraph, pIdx) => (
              <p key={pIdx} className="text-[15px] leading-[1.65] text-[#CBD5E1]">
                {paragraph.map((seg, sIdx) =>
                  seg.linkToolId ? (
                    <button
                      key={sIdx}
                      type="button"
                      onClick={() => onSelectToolId(seg.linkToolId!)}
                      className="text-[#4B83FF] hover:text-[#78A6FF] hover:underline font-medium cursor-pointer"
                    >
                      {seg.text}
                    </button>
                  ) : (
                    <React.Fragment key={sIdx}>{seg.text}</React.Fragment>
                  )
                )}
              </p>
            ))}
          </section>

          {/* Visual Example Chart Card (TradingView Knowledge Base Style) */}
          <div className="rounded-2xl bg-[#1A1D24] border border-[#282D3A] p-4 sm:p-6">
            <div className="rounded-xl overflow-hidden bg-white border border-[#E2E8F0] shadow-lg">
              <svg
                viewBox="0 0 580 264"
                className="w-full h-auto block select-none"
                role="img"
                aria-label={`Chart diagram illustrating the ${doc.title}`}
              >
                {/* Mini chart header */}
                <rect x="0" y="0" width="580" height="24" fill="#F8FAFC" />
                <line x1="0" y1="24" x2="580" y2="24" stroke="#E2E8F0" strokeWidth="1" />
                <text x="12" y="15" fontSize="8.5" fontWeight="700" fontFamily="sans-serif" fill="#0F172A">
                  KESTREL
                </text>
                <text x="72" y="15" fontSize="8" fontFamily="sans-serif" fill="#475569">
                  {doc.categoryLabel} · {doc.name}
                </text>
                <text x="195" y="15" fontSize="7.5" fontFamily="monospace" fill="#089981">
                  O 237.40  H 241.20  L 236.65  C 240.15 (+1.16%)
                </text>

                {/* Mini left drawing sidebar */}
                <rect x="0" y="24" width="88" height="240" fill="#F8FAFC" />
                <line x1="88" y1="24" x2="88" y2="264" stroke="#E2E8F0" strokeWidth="1" />
                <rect x="6" y="34" width="76" height="18" rx="3" fill="#1E293B" />
                <text x="14" y="46" fontSize="7.5" fontFamily="sans-serif" fill="#FFFFFF" fontWeight="600">
                  {doc.name.slice(0, 13)}
                </text>
                {[60, 76, 92, 108, 124, 140, 156, 172].map((y, idx) => (
                  <g key={y}>
                    <rect
                      x="10"
                      y={y}
                      width={idx % 2 === 0 ? 54 : 44}
                      height="6"
                      rx="2"
                      fill="#CBD5E1"
                    />
                  </g>
                ))}

                {/* Main chart grid */}
                <rect x="88" y="24" width="440" height="218" fill="#FFFFFF" />
                {[58, 94, 130, 166, 202].map((y) => (
                  <line key={y} x1="88" y1={y} x2="528" y2={y} stroke="#F1F5F9" strokeWidth="1" />
                ))}
                {[150, 224, 298, 372, 446].map((x) => (
                  <line key={x} x1={x} y1="24" x2={x} y2="242" stroke="#F1F5F9" strokeWidth="1" />
                ))}

                {/* Price scale */}
                <rect x="528" y="24" width="52" height="218" fill="#FFFFFF" />
                <line x1="528" y1="24" x2="528" y2="242" stroke="#E2E8F0" strokeWidth="1" />
                {[
                  { y: 61, v: '242.50' },
                  { y: 97, v: '235.00' },
                  { y: 133, v: '227.50' },
                  { y: 169, v: '220.00' },
                  { y: 205, v: '212.50' },
                ].map((p) => (
                  <text key={p.v} x="534" y={p.y} fontSize="7.5" fontFamily="monospace" fill="#64748B">
                    {p.v}
                  </text>
                ))}

                {/* Time axis */}
                <rect x="88" y="242" width="492" height="22" fill="#FFFFFF" />
                <line x1="88" y1="242" x2="580" y2="242" stroke="#E2E8F0" strokeWidth="1" />
                {[
                  { x: 144, label: 'Aug' },
                  { x: 220, label: '14' },
                  { x: 294, label: 'Sep' },
                  { x: 370, label: '16' },
                  { x: 444, label: 'Oct' },
                ].map((t) => (
                  <text key={t.label} x={t.x} y="256" fontSize="7.5" fontFamily="sans-serif" fill="#64748B">
                    {t.label}
                  </text>
                ))}

                {/* Candlesticks */}
                {SAMPLE_CANDLES.map((c, idx) => {
                  const bullish = c.c <= c.o;
                  const fill = bullish ? '#089981' : '#F23645';
                  const top = Math.min(c.o, c.c);
                  const height = Math.max(3, Math.abs(c.c - c.o));
                  return (
                    <g key={idx}>
                      <line x1={c.x} y1={c.h} x2={c.x} y2={c.l} stroke={fill} strokeWidth="1.2" />
                      <rect x={c.x - 3.2} y={top} width="6.4" height={height} fill={fill} rx="0.6" />
                    </g>
                  );
                })}

                {/* Tool-specific Drawing Illustration */}
                <ToolDiagramOverlay kind={doc.diagramKind} />

                {/* Cyan-bordered Callout Annotation Box (matching Screenshot 3) */}
                <g>
                  <rect
                    x="324"
                    y="168"
                    width="192"
                    height="64"
                    rx="4"
                    fill="#F8FDFF"
                    fillOpacity="0.96"
                    stroke="#38BDF8"
                    strokeWidth="1.2"
                  />
                  <foreignObject x="330" y="172" width="180" height="56">
                    <div
                      style={{
                        fontSize: '8.2px',
                        lineHeight: '1.35',
                        color: '#0F172A',
                        fontFamily: 'system-ui, -apple-system, sans-serif',
                        fontWeight: 500,
                      }}
                    >
                      {doc.diagramCallout}
                    </div>
                  </foreignObject>
                </g>
              </svg>
            </div>
          </div>

          {/* How to Draw & Tips */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl bg-[#131722] border border-[#222836] p-4 space-y-2.5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
                How to draw
              </h4>
              <ol className="space-y-2 text-[13px] leading-relaxed text-[#CBD5E1] list-decimal list-inside">
                {doc.howToDraw.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>
            </div>
            <div className="rounded-xl bg-[#131722] border border-[#222836] p-4 space-y-2.5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
                Tips &amp; shortcuts
              </h4>
              <ul className="space-y-2 text-[13px] leading-relaxed text-[#CBD5E1] list-disc list-inside">
                {doc.tips.map((tip, idx) => (
                  <li key={idx}>{tip}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Related Tools */}
          {doc.relatedTools.length > 0 && (
            <div className="pt-1 space-y-2.5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
                Related drawing tools
              </h4>
              <div className="flex flex-wrap gap-2">
                {doc.relatedTools.map((relId) => {
                  const relDef = ALL_DRAWING_TOOLS.find((t) => t.id === relId);
                  if (!relDef) return null;
                  const RelIcon = relDef.icon;
                  return (
                    <button
                      key={relId}
                      type="button"
                      onClick={() => onSelectToolId(relId)}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#161B26] hover:bg-[#1E2534] border border-[#2B313F] text-xs text-[#E2E8F0] transition-colors cursor-pointer"
                    >
                      <RelIcon className="w-3.5 h-3.5 text-[#4B83FF]" />
                      <span>{relDef.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
