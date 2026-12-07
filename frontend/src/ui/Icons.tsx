/// Shared icon single source of truth — prefer re-exporting from lucide-react.
/// Only write a hand-rolled SVG fallback when lucide has no equivalent shape
/// (brand / ClawsNext-proprietary glyphs). Icons never own colour: stroke uses
/// `currentColor` and size comes from the `size` prop (or CSS) at the call site.

import React from 'react'
import { CircleX } from 'lucide-react'

export {
  CircleX as IconCircleX,
  Copy as IconCopy,
  Check as IconCheck,
  Folder as IconFolder,
  FolderPlus as IconFolderPlus,
  Plug as IconPlug,
  Send as IconSend,
  Save as IconSave,
  Share2 as IconShare,
  Square as IconSquare,
  X as IconX,
  Wrench as IconWrench,
  Brain as IconBrain,
  FlaskConical as IconFlaskConical,
  Bot as IconBot,
  Sprout as IconSprout,
  Search as IconSearch,
  ArrowLeft as IconArrowLeft,
  ArrowRight as IconArrowRight,
  Activity as IconActivity,
  Grid as IconGrid,
  Monitor as IconMonitor,
  FileText as IconFile,
  Globe as IconGlobe,
  Compass as IconBrowser,
  MessageCircle as IconMessageCircle,
  BookOpen as IconBookOpen,
  ChevronDown as IconChevronDown,
  ChevronsDown as IconChevronsDown,
  ChevronRight as IconChevronRight,
  Star as IconStar,
  Trash2 as IconTrash2,
  Edit3 as IconEdit3,
  Camera as IconCamera,
  Crop as IconCrop,
  Crosshair as IconCrosshair,
  Image as IconImage,
  Keyboard as IconKeyboard,
  Type as IconType,
  GripVertical as IconGrip,
  Pin as IconPin,
  PinOff as IconPinOff,
  Palette as IconPalette,
  Shield as IconShield,
  Smartphone as IconSmartphone,
  Sparkles as IconSparkles,
  BrushCleaning as IconBrushCleaning,
  Store as IconStore,
  Minus as IconMinus,
  Plus as IconPlus,
  History as IconHistory,
  Play as IconPlay,
  Mic as IconMic,
  Eye as IconEye,
  EyeOff as IconEyeOff,
  TriangleAlert as IconAlertTriangle,
  Puzzle as IconPuzzle,
  Upload as IconUpload,
  Package as IconPackage,
  Code as IconCode,
  BookOpen as IconBook,
  Download as IconDownload,
  ExternalLink as IconExternalLink,
  RefreshCw as IconRefresh,
  RotateCcw as IconRotateCcw,
  Cpu as IconCpu,
  Layers as IconLayers,
  Box as IconBox,
  Rocket as IconRocket,
  HardDrive as IconHardDrive,
  AppWindow as IconAppWindow,
  Maximize as IconMaximize,
  Minimize as IconMinimize,
  Radio as IconRadio,
  Quote as IconQuote,
  Settings as IconSettings,
  SlidersHorizontal as IconSliders,
  MoreHorizontal as IconMoreHorizontal,
  PanelLeft as IconPanelLeft,
  PanelLeftClose as IconPanelLeftClose,
  PanelLeftOpen as IconPanelLeftOpen,
  PanelRight as IconPanelRight,
  PanelRightOpen as IconPanelRightOpen,
  PanelRightClose as IconPanelRightClose,
  ArchiveRestore as IconRestore,
  Clock3 as IconClock3,
  LayoutDashboard as IconLayoutDashboard,
  Pencil as IconPencil,
  CircleAlert as IconAlertCircle,
  Info as IconInfo,
  ChartColumn as IconChartColumn,
  ChevronUp as IconChevronUp,
  Circle as IconCircle,
  Menu as IconMenu,
  KeyRound as IconKeyRound,
  ServerOff as IconServerOff,
  FileX as IconFileX,
  Server as IconServer,
  Paperclip as IconPaperclip,
  List as IconList,
  Loader2 as IconLoader2,
} from 'lucide-react'

export function ErrorXIcon({ size = 40 }: { size?: number }) {
  return <CircleX size={size} strokeWidth={1.5} />
}

/** ClawsNext-proprietary workflow glyph (three nodes + connectors) — no lucide equivalent, kept hand-rolled. */
export function IconWorkflow({
  size = 14,
  style,
  className,
}: {
  size?: number
  style?: React.CSSProperties
  className?: string
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      className={className}
    >
      <rect x="2" y="7" width="6" height="10" rx="2" />
      <rect x="9" y="4" width="6" height="16" rx="2" />
      <rect x="16" y="7" width="6" height="10" rx="2" />
      <line x1="8" y1="12" x2="9" y2="12" />
      <line x1="15" y1="12" x2="16" y2="12" />
    </svg>
  )
}

/** Terminal glyph — window frame + prompt. lucide's `Terminal` is a bare `>_` without the frame, so kept hand-rolled for parity. */
export function IconTerminal({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="4" width="20" height="16" rx="2.5" />
      <path d="M6 9 L9 12 L6 15" />
    </svg>
  )
}

/**
 * 面板开关图标（自绘家族）。
 *
 * 为什么不用 lucide 的 panel-* ：那几枚在 16px 下箭头只有 2×4px，
 * 渲染出来基本就是「方框 + 一根竖线」，箭头完全看不见。
 *
 * 为什么是 16 网格：这些图标**只**以 16px 渲染（28px 按钮内），24 网格
 * 缩到 16px 是 0.67 倍非整数缩放，描边和端点全落在半像素上，必然发糊。
 * 改用 viewBox 0 0 16 16 后 1 单位 = 1px，描边 1.5 即 1.5px。
 *
 * 骨架：圆角方框 + 一条分隔竖线 + 一个 chevron（4×6.5）。箭头整块落在
 * 宽半区内，与竖线、外框各留约 1px —— 旧版把箭头固定画在 x=12 居中，
 * `side=right+dir=right` / `side=left+dir=left` 两种组合会横穿竖线。
 *
 * 方向规则（与 lucide 官方语义一致）：
 *   展开 → 箭头指向内容区：左侧板朝右、右侧板朝左
 *   收起 → 箭头指向边框：  左侧板朝左、右侧板朝右
 * 用 side 决定竖线在哪一侧（哪一侧有面板），dir 决定箭头朝哪。
 */
export type IconPanelSide = 'left' | 'right'
export type IconPanelDir = 'left' | 'right'

/** 竖线：x=5.6（面板在左）/ 10.4（面板在右），上下各留 1.5 单位内边距 */
const PANEL_DIVIDER: Record<IconPanelSide, string> = {
  left: 'M5.6 1.5v13',
  right: 'M10.4 1.5v13',
}

/** 箭头：宽 4、高 6.5，画在宽半区中央；尖朝 dir */
const PANEL_ARROW: Record<IconPanelSide, Record<IconPanelDir, string>> = {
  right: {
    left: 'M8 4.75 4 8l4 3.25',
    right: 'M4 4.75 8 8l-4 3.25',
  },
  left: {
    left: 'M12 4.75 8 8l4 3.25',
    right: 'M8 4.75 12 8l-4 3.25',
  },
}

export function IconPanelToggle({
  size = 16,
  strokeWidth = 1.5,
  side = 'right',
  dir = 'right',
}: {
  size?: number
  strokeWidth?: number
  side?: IconPanelSide
  dir?: IconPanelDir
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="1.5" y="1.5" width="13" height="13" rx="2.5" />
      <path d={PANEL_DIVIDER[side]} />
      <path d={PANEL_ARROW[side][dir]} />
    </svg>
  )
}
