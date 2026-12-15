import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function BaseIcon({ size = 14, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.35}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export function HomeIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M2.5 7.2 8 2.5l5.5 4.7" />
      <path d="M4 6.2V13.5h8V6.2" />
      <path d="M6.5 13.5V9.8h3v3.7" />
    </BaseIcon>
  );
}

export function CursorSelectIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 2.2v10.6l2.8-2.6 2.1 3.6 1.5-.8-2.1-3.6h3.7L4 2.2z" fill="currentColor" stroke="none" />
    </BaseIcon>
  );
}

export function ShapeRectIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2.5" y="3.2" width="11" height="9.6" rx="1" />
    </BaseIcon>
  );
}

export function ShapeCircleIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="8" cy="8" r="5.2" />
    </BaseIcon>
  );
}

export function TypeTextIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M3.2 4V2.8h9.6V4" />
      <path d="M8 2.8v10.4" />
      <path d="M5.8 13.2h4.4" />
    </BaseIcon>
  );
}

export function NullBoxIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2.8" y="2.8" width="10.4" height="10.4" strokeDasharray="2 1.8" />
      <path d="M5.5 8h5M8 5.5v5" />
    </BaseIcon>
  );
}

export function CameraIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2" y="4.2" width="8.5" height="7.6" rx="1" />
      <path d="M10.5 6.8 14 4.8v6.4l-3.5-2" />
    </BaseIcon>
  );
}

export function MediaImportIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2" y="2.8" width="12" height="10.4" rx="1" />
      <circle cx="5.6" cy="6" r="1.1" fill="currentColor" stroke="none" />
      <path d="m2.5 11.5 3.4-3.3 2.5 2.4 2.1-2 3 2.9" />
    </BaseIcon>
  );
}

export function UndoIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M5.2 4.2 2.4 6.8l2.8 2.6" />
      <path d="M2.8 6.8h6.7a3.5 3.5 0 0 1 0 7H6.8" />
    </BaseIcon>
  );
}

export function RedoIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="m10.8 4.2 2.8 2.6-2.8 2.6" />
      <path d="M13.2 6.8H6.5a3.5 3.5 0 0 0 0 7h2.7" />
    </BaseIcon>
  );
}

export function FolderXmlIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M2 4.2h4l1.4 1.6H14v7.4H2V4.2z" />
    </BaseIcon>
  );
}

export function CompIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2" y="2.8" width="12" height="10.4" rx="1" />
      <circle cx="6.2" cy="8.2" r="2.1" />
      <path d="m8.2 10.6 2.6-4.8 2.2 4.8H8.2z" />
    </BaseIcon>
  );
}

export function CompFromFootageIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="1.8" y="3.8" width="4.4" height="8.4" rx="0.6" />
      <path d="M3 5.6h2M3 8h2M3 10.4h2" />
      <rect x="6.2" y="2.8" width="8" height="10.4" rx="0.8" />
      <circle cx="9.6" cy="8.4" r="1.6" />
      <path d="m10.6 10.2 1.8-3.4 1.3 3.4h-3.1z" />
    </BaseIcon>
  );
}

export function ExportIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M8 10.5V2.5" />
      <path d="M5 5.2 8 2.2l3 3" />
      <path d="M2.5 10.2v3.3h11v-3.3" />
    </BaseIcon>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="7" cy="7" r="4.4" />
      <path d="m10.4 10.4 3.2 3.2" />
    </BaseIcon>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="m6 3.5 4.5 4.5L6 12.5" />
    </BaseIcon>
  );
}

export function EyeIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M1.6 8s2.4-4.2 6.4-4.2S14.4 8 14.4 8s-2.4 4.2-6.4 4.2S1.6 8 1.6 8z" />
      <circle cx="8" cy="8" r="1.8" />
    </BaseIcon>
  );
}

export function EyeOffIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M2.2 2.2 13.8 13.8" />
      <path d="M6.4 4.1A6.6 6.6 0 0 1 8 3.8c4 0 6.4 4.2 6.4 4.2a11 11 0 0 1-2.2 2.7" />
      <path d="M4.2 5.4A11.4 11.4 0 0 0 1.6 8s2.4 4.2 6.4 4.2c.9 0 1.7-.2 2.4-.5" />
    </BaseIcon>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="3.4" y="7.2" width="9.2" height="6.4" rx="1" />
      <path d="M5.4 7.2V5.3a2.6 2.6 0 0 1 5.2 0v1.9" />
    </BaseIcon>
  );
}

export function UnlockIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="3.4" y="7.2" width="9.2" height="6.4" rx="1" />
      <path d="M5.4 7.2V5.3a2.6 2.6 0 0 1 4.9-1.2" />
    </BaseIcon>
  );
}

export function PlayIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <polygon points="4.2 2.8 13 8 4.2 13.2" fill="currentColor" stroke="none" />
    </BaseIcon>
  );
}

export function PauseIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="3.8" y="3" width="3" height="10" rx="0.5" fill="currentColor" stroke="none" />
      <rect x="9.2" y="3" width="3" height="10" rx="0.5" fill="currentColor" stroke="none" />
    </BaseIcon>
  );
}

export function SkipStartIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2.8" y="3.2" width="1.6" height="9.6" fill="currentColor" stroke="none" />
      <polygon points="12.8 3.2 5.4 8 12.8 12.8" fill="currentColor" stroke="none" />
    </BaseIcon>
  );
}

export function SkipEndIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <polygon points="3.2 3.2 10.6 8 3.2 12.8" fill="currentColor" stroke="none" />
      <rect x="11.6" y="3.2" width="1.6" height="9.6" fill="currentColor" stroke="none" />
    </BaseIcon>
  );
}

export function StepBackIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4.2 3.4v9.2" />
      <polygon points="12.2 3.6 6.2 8 12.2 12.4" fill="currentColor" stroke="none" />
    </BaseIcon>
  );
}

export function StepFwdIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <polygon points="3.8 3.6 9.8 8 3.8 12.4" fill="currentColor" stroke="none" />
      <path d="M11.8 3.4v9.2" />
    </BaseIcon>
  );
}

export function LoopIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M11.4 2.4 13.8 4.6 11.4 6.8" />
      <path d="M2.5 8V6.8a2.2 2.2 0 0 1 2.2-2.2h9" />
      <path d="M4.6 13.6 2.2 11.4 4.6 9.2" />
      <path d="M13.5 8v1.2a2.2 2.2 0 0 1-2.2 2.2h-9" />
    </BaseIcon>
  );
}

export function VolumeIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <polygon points="2.5 6.2 5.4 6.2 8.8 3.4 8.8 12.6 5.4 9.8 2.5 9.8" />
      <path d="M11.2 5.6a3.4 3.4 0 0 1 0 4.8" />
      <path d="M13 3.9a5.8 5.8 0 0 1 0 8.2" />
    </BaseIcon>
  );
}

export function VolumeMuteIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <polygon points="2.5 6.2 5.4 6.2 8.8 3.4 8.8 12.6 5.4 9.8 2.5 9.8" />
      <path d="m11 6 3.4 4M14.4 6 11 10" />
    </BaseIcon>
  );
}

export function SplitIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M8 2v12" strokeDasharray="2 1.5" />
      <path d="M2.5 5.2h3.5v5.6H2.5zM10 5.2h3.5v5.6H10z" />
    </BaseIcon>
  );
}

export function DuplicateIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="5.4" y="5.4" width="8.2" height="8.2" rx="1" />
      <path d="M3.4 10.6H2.8a.8.8 0 0 1-.8-.8V3.2a.8.8 0 0 1 .8-.8h6.6a.8.8 0 0 1 .8.8v.6" />
    </BaseIcon>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M2.8 4.4h10.4" />
      <path d="M6 4.4V2.8h4v1.6" />
      <path d="M4.2 4.4v8.8a.8.8 0 0 0 .8.8h6a.8.8 0 0 0 .8-.8V4.4" />
      <path d="M6.6 7v4.4M9.4 7v4.4" />
    </BaseIcon>
  );
}

export function KeyframeIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="5" y="5" width="6" height="6" transform="rotate(45 8 8)" />
    </BaseIcon>
  );
}

export function BookmarkIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4.2 2.4h7.6v11.2L8 10.8l-3.8 2.8V2.4z" />
    </BaseIcon>
  );
}

export function GroupIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2.4" y="2.4" width="11.2" height="11.2" rx="1" strokeDasharray="2.5 1.8" />
      <rect x="5" y="5" width="6" height="6" rx="0.6" />
    </BaseIcon>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <circle cx="8" cy="8" r="2.4" />
      <path d="M8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M12.2 3.8l-1.1 1.1M4.9 11.1l-1.1 1.1" />
    </BaseIcon>
  );
}

export function CheckerboardIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="0.8" />
      <rect x="2.2" y="2.2" width="5.8" height="5.8" fill="currentColor" stroke="none" opacity="0.55" />
      <rect x="8" y="8" width="5.8" height="5.8" fill="currentColor" stroke="none" opacity="0.55" />
    </BaseIcon>
  );
}

export function FontIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M3 13 6.8 3h1.4L12 13" />
      <path d="M4.4 9.8h6.2" />
    </BaseIcon>
  );
}

export function FilmIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2" y="2.6" width="12" height="10.8" rx="1" />
      <path d="M4.8 2.6v10.8M11.2 2.6v10.8M2 6h2.8M2 10h2.8M11.2 6H14M11.2 10H14" />
    </BaseIcon>
  );
}

export function AudioWaveIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M2.5 8v0M5 5.4v5.2M7.5 3.2v9.6M10 4.8v6.4M12.5 6.4v3.2" />
    </BaseIcon>
  );
}

export function FxIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M3.2 12.6V4.2a1.4 1.4 0 0 1 1.4-1.4H6.5" />
      <path d="M2.2 7.2h4" />
      <path d="m8.8 7 4.4 5.4M13.2 7l-4.4 5.4" />
    </BaseIcon>
  );
}

export function BulbIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M5.6 10.6c-.8-.7-1.4-1.8-1.4-3a3.8 3.8 0 1 1 7.6 0c0 1.2-.6 2.3-1.4 3-.4.4-.6.9-.6 1.4H6.2c0-.5-.2-1-.6-1.4z" />
      <path d="M6.4 13.8h3.2" />
    </BaseIcon>
  );
}

export function LayersIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <polygon points="8 2.4 14 5.6 8 8.8 2 5.6 8 2.4" />
      <path d="m2 8.6 6 3.2 6-3.2" />
      <path d="m2 11.2 6 3.2 6-3.2" />
    </BaseIcon>
  );
}

export function SlidersIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M2.5 4.4h11M2.5 8h11M2.5 11.6h11" />
      <circle cx="5.4" cy="4.4" r="1.3" fill="currentColor" />
      <circle cx="10.4" cy="8" r="1.3" fill="currentColor" />
      <circle cx="6.8" cy="11.6" r="1.3" fill="currentColor" />
    </BaseIcon>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M8 3v10M3 8h10" />
    </BaseIcon>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="m4 4 8 8M12 4l-8 8" />
    </BaseIcon>
  );
}

export function ListIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M2.8 4.2h10.4M2.8 8h10.4M2.8 11.8h10.4" />
    </BaseIcon>
  );
}

export function GridIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2.4" y="2.4" width="4.6" height="4.6" rx="0.6" />
      <rect x="9" y="2.4" width="4.6" height="4.6" rx="0.6" />
      <rect x="2.4" y="9" width="4.6" height="4.6" rx="0.6" />
      <rect x="9" y="9" width="4.6" height="4.6" rx="0.6" />
    </BaseIcon>
  );
}

export function ArrowLeftIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M12.5 8H3.5" />
      <path d="M7.2 4.2 3.4 8l3.8 3.8" />
    </BaseIcon>
  );
}

export function LinkIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M6.6 9.4 9.4 6.6" />
      <path d="M8.5 4.8 10 3.3a2.4 2.4 0 0 1 3.4 3.4l-1.5 1.5" />
      <path d="M7.5 11.2 6 12.7a2.4 2.4 0 0 1-3.4-3.4l1.5-1.5" />
    </BaseIcon>
  );
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M8 12.5V3.5" />
      <path d="M4.2 7.2 8 3.4l3.8 3.8" />
    </BaseIcon>
  );
}

export function ArrowDownIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M8 3.5v9" />
      <path d="M4.2 8.8 8 12.6l3.8-3.8" />
    </BaseIcon>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M10 3.5 5.5 8 10 12.5" />
    </BaseIcon>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="m3 8.4 3.2 3.2L13 4.6" />
    </BaseIcon>
  );
}

export function CurveIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M2.5 12.5C6.2 12.5 5.8 3.5 13.5 3.5" />
      <circle cx="2.8" cy="12.2" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="13.2" cy="3.8" r="1.2" fill="currentColor" stroke="none" />
    </BaseIcon>
  );
}

export function QrCodeIcon(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <rect x="2.2" y="2.2" width="4.4" height="4.4" rx="0.6" />
      <rect x="9.4" y="2.2" width="4.4" height="4.4" rx="0.6" />
      <rect x="2.2" y="9.4" width="4.4" height="4.4" rx="0.6" />
      <path d="M9.4 9.4h1.6v1.6H9.4zM12.2 9.4h1.6v1.6h-1.6zM9.4 12.2h1.6v1.6H9.4zM12.2 12.2h1.6v1.6h-1.6z" />
    </BaseIcon>
  );
}
