import React from 'react';
import { Cpu, Globe, Plug, Sparkles } from 'lucide-react';

interface ProviderIconProps {
  providerId: string;
  className?: string;
}

function Mark({
  className,
  children,
  tile
}: {
  className?: string;
  children: React.ReactNode;
  tile: string;
}): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={`h-10 w-10 rounded-token-md inline-flex items-center justify-center shrink-0 ${tile} ${className || ''}`}
    >
      {children}
    </span>
  );
}

function Svg({ d }: { d: string }): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden={true}>
      <path d={d} />
    </svg>
  );
}

const PATHS = {
  openai:
    'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z',
  gemini:
    'M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81',
  anthropic:
    'M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z',
  deepgram:
    'M11.203 24H1.517a.364.364 0 0 1-.258-.62l6.239-6.275a.366.366 0 0 1 .259-.108h3.52c2.723 0 5.025-2.127 5.107-4.845a5.004 5.004 0 0 0-4.999-5.148H7.613v4.646c0 .2-.164.364-.365.364H.968a.365.365 0 0 1-.363-.364V.364C.605.164.768 0 .969 0h10.416c6.684 0 12.111 5.485 12.01 12.187C23.293 18.77 17.794 24 11.202 24z',
  mistral:
    'M1.5 5.25h3v13.5h-3zm6 0h3v13.5h-3zm6 0h3v13.5h-3zm6 0h3v13.5h-3z',
  groq: 'M3 4.5h7.5v3H6v9h4.5v3H3zm10.5 0H21v15h-7.5v-3H18v-9h-4.5z',
  elevenlabs: 'M4.5 3h3v18h-3zm6 3h3v12h-3zm6-1.5h3v15h-3z',
  openrouter: 'M4 12a8 8 0 0 1 8-8v3a5 5 0 1 0 5 5h3A8 8 0 1 1 4 12zm9-1V4l7 7h-5v3z'
} as const;

/**
 * Brand tile for a Models provider card. Known brands get a mark; everything
 * else falls back to a neutral plug/sparkles glyph.
 */
export function ProviderIcon({ providerId, className }: ProviderIconProps): React.JSX.Element {
  const id = providerId.toLowerCase();

  if (id === 'openai' || id === 'openai-compatible') {
    return (
      <Mark className={className} tile="bg-ink text-on-primary">
        <Svg d={PATHS.openai} />
      </Mark>
    );
  }
  if (id === 'gemini') {
    return (
      <Mark className={className} tile="bg-[#3186FF] text-white">
        <Svg d={PATHS.gemini} />
      </Mark>
    );
  }
  if (id === 'anthropic') {
    return (
      <Mark className={className} tile="bg-[#D97757] text-white">
        <Svg d={PATHS.anthropic} />
      </Mark>
    );
  }
  if (id === 'groq') {
    return (
      <Mark className={className} tile="bg-[#F55036] text-white">
        <Svg d={PATHS.groq} />
      </Mark>
    );
  }
  if (id === 'mistral') {
    return (
      <Mark className={className} tile="bg-[#FA520F] text-white">
        <Svg d={PATHS.mistral} />
      </Mark>
    );
  }
  if (id === 'deepgram') {
    return (
      <Mark className={className} tile="bg-[#101416] text-[#13EF93]">
        <Svg d={PATHS.deepgram} />
      </Mark>
    );
  }
  if (id === 'elevenlabs') {
    return (
      <Mark className={className} tile="bg-ink text-on-primary">
        <Svg d={PATHS.elevenlabs} />
      </Mark>
    );
  }
  if (id === 'openrouter') {
    return (
      <Mark className={className} tile="bg-[#5B6B82] text-white">
        <Svg d={PATHS.openrouter} />
      </Mark>
    );
  }
  if (id === 'gnani') {
    return (
      <Mark className={className} tile="bg-accent-fill text-on-primary">
        <span className="text-token-sm font-medium">Gn</span>
      </Mark>
    );
  }
  if (id === 'browser-speech') {
    return (
      <Mark className={className} tile="bg-surface-strong border border-hairline text-accent">
        <Globe className="w-5 h-5" />
      </Mark>
    );
  }
  if (id === 'rules') {
    return (
      <Mark className={className} tile="bg-accent-fill text-on-primary">
        <Sparkles className="w-5 h-5" />
      </Mark>
    );
  }
  if (id === 'local-stt' || id === 'local-llm' || id === 'library-stt' || id === 'library-llm') {
    return (
      <Mark className={className} tile="bg-surface-strong border border-hairline text-ink">
        <Cpu className="w-5 h-5" />
      </Mark>
    );
  }

  return (
    <Mark className={className} tile="bg-accent/10 text-accent border border-hairline">
      <Plug className="w-5 h-5" />
    </Mark>
  );
}
