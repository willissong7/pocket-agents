import { useId } from 'react';

export type AgentBrandKey =
  | 'codex'
  | 'agy'
  | 'claude'
  | 'opencode'
  | 'pi'
  | 'sandbox';

export interface IconProps {
  size?: number;
  className?: string;
  title?: string;
}

/**
 * 将白名单 agent.id、外部 provider 标识或显示名称归一化为品牌图标键。
 */
export function resolveAgentBrandKey(agentIdOrName: string): AgentBrandKey {
  const normalized = agentIdOrName.trim().toLowerCase();
  if (normalized.includes('sandbox') || normalized === 'demo') return 'sandbox';
  if (normalized.includes('agy') || normalized.includes('antigravity')) return 'agy';
  if (normalized.includes('claude')) return 'claude';
  if (normalized.includes('opencode')) return 'opencode';
  if (normalized === 'pi' || normalized.startsWith('pi ') || normalized.includes('pi-')) {
    return 'pi';
  }
  return 'codex';
}

/**
 * Pocket Agent 软件主 Logo（纯透明满幅折纸口袋 · 香槟暖砂 × 奶油象牙 · 深埋 5 大真实 Agent 错落卡片）。
 */
export function PocketAgentLogo({
  size = 32,
  className = '',
  title = 'Pocket Agent',
}: IconProps) {
  const uid = useId();
  const clipId = `${uid}-clip`;
  const agyGradId = `${uid}-agy`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      className={`inline-block shrink-0 ${className}`.trim()}
      role="img"
      aria-label={title}
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="6" y="4" width="116" height="118" rx="16" />
        </clipPath>
        <linearGradient id={agyGradId} x1="2" y1="22" x2="22" y2="2" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2563EB" />
          <stop offset="48%" stopColor="#0EA5E9" />
          <stop offset="78%" stopColor="#10B981" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      <g transform="translate(64 64) scale(1.26) translate(-64 -66)">
        <polygon points="18,52 34,36 34,70 18,80" fill="#3a3029" />
        <polygon points="34,36 94,36 94,70 34,70" fill="#4f4238" />
        <polygon points="94,36 110,52 110,80 94,70" fill="#3a3029" />
        <polygon points="18,52 34,60 94,60 110,52 110,92 18,92" fill="#211b17" />

        <g clipPath={`url(#${clipId})`}>
          {/* 袋内深处半露的多彩 Agent 小卡边角 */}
          <g transform="translate(15 44) rotate(-28)">
            <rect x="0" y="0" width="22" height="22" rx="6" fill="#93c5fd" fillOpacity="0.88" />
          </g>
          <g transform="translate(92 42) rotate(28)">
            <rect x="0" y="0" width="22" height="22" rx="6" fill="#f9a8d4" fillOpacity="0.88" />
          </g>
          <g transform="translate(38 26) rotate(-14)">
            <rect x="0" y="0" width="21" height="21" rx="5.5" fill="#fde68a" fillOpacity="0.92" />
          </g>
          <g transform="translate(71 25) rotate(16)">
            <rect x="0" y="0" width="21" height="21" rx="5.5" fill="#86efac" fillOpacity="0.92" />
          </g>

          {/* 后排左：Pi Agent */}
          <g transform="translate(22 39) rotate(-20)">
            <rect x="-1.2" y="-1.2" width="26.4" height="26.4" rx="7.2" fill="#211b17" />
            <rect x="0" y="0" width="24" height="24" rx="6.5" fill="#ece6dd" />
            <svg x="4" y="4" width="16" height="16" viewBox="0 0 800 800">
              <path fill="#F09082" d="M165.29 165.29H517.36V400H400V282.65H165.29Z" />
              <path fill="#4D9ABF" d="M165.29 282.65H282.65V400H400V517.36H282.65V634.72H165.29Z" />
              <path fill="#F1BE58" d="M517.36 400H634.72V634.72H517.36Z" />
            </svg>
          </g>

          {/* 后排右：OpenCode */}
          <g transform="translate(82 36) rotate(19)">
            <rect x="-1.2" y="-1.2" width="26.4" height="26.4" rx="7.2" fill="#211b17" />
            <rect x="0" y="0" width="24" height="24" rx="6.5" fill="#ece6dd" />
            <svg x="4" y="4" width="16" height="16" viewBox="0 0 512 512">
              <path d="M320 224V352H192V224H320Z" fill="#94a3b8" />
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M384 416H128V96H384V416ZM320 160H192V352H320V160Z"
                fill="#0f172a"
              />
            </svg>
          </g>

          {/* 中排：AGY CLI */}
          <g transform="translate(51 24) rotate(5)">
            <rect x="-1.4" y="-1.4" width="30.8" height="30.8" rx="8.5" fill="#211b17" />
            <rect x="0" y="0" width="28" height="28" rx="7.5" fill="#f5f0e8" />
            <svg x="4.5" y="4.5" width="19" height="19" viewBox="0 0 24 24">
              <path
                fill={`url(#${agyGradId})`}
                d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z"
              />
            </svg>
          </g>

          {/* 中下夹层边角 */}
          <g transform="translate(55 54) rotate(-6)">
            <rect x="-1.2" y="-1.2" width="24.4" height="24.4" rx="6.5" fill="#211b17" />
            <rect x="0" y="0" width="22" height="22" rx="6" fill="#dcd2c6" />
          </g>

          {/* 前排右：Claude Code */}
          <g transform="translate(67 44) rotate(12)">
            <rect x="-1.5" y="-1.5" width="33" height="33" rx="9" fill="#211b17" />
            <rect x="0" y="0" width="30" height="30" rx="8" fill="#fffdf9" />
            <svg x="5" y="5" width="20" height="20" viewBox="0 0 24 24">
              <path
                fill="#D97757"
                d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
              />
            </svg>
          </g>

          {/* 前排左：Codex CLI */}
          <g transform="translate(31 46) rotate(-9)">
            <rect x="-1.5" y="-1.5" width="35" height="35" rx="9.5" fill="#211b17" />
            <rect x="0" y="0" width="32" height="32" rx="8.5" fill="#fffdf9" />
            <svg x="5.5" y="5.5" width="21" height="21" viewBox="0 0 24 24">
              <path
                fill="#10b981"
                fillRule="evenodd"
                d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"
              />
            </svg>
          </g>
        </g>

        {/* 香槟暖砂右折翼 + 奶油象牙主前襟 */}
        <path d="M110 52L56 81L110 95V52Z" fill="#c5b29b" />
        <path
          d="M18 52L110 95V97C110 105.84 102.84 113 94 113H34C25.16 113 18 105.84 18 97V52Z"
          fill="#f6f1e9"
        />
        <path d="M18 52L110 95" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
      </g>
    </svg>
  );
}

/**
 * 暗色极客风项目目录图标（替代原生文件夹 Emoji）。
 */
export function WorkspaceFolderIcon({
  size = 14,
  className = '',
  title = '工作目录',
}: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`inline-block shrink-0 ${className}`.trim()}
      aria-label={title}
    >
      <path
        d="M3 6.75A2.75 2.75 0 0 1 5.75 4h3.55c.62 0 1.2.3 1.56.8l.95 1.32c.24.33.62.53 1.03.53h5.41A2.75 2.75 0 0 1 21 9.4v7.85A2.75 2.75 0 0 1 18.25 20H5.75A2.75 2.75 0 0 1 3 17.25V6.75Z"
        fill="rgba(56, 189, 248, 0.16)"
        stroke="#7dd3fc"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M3.3 9.75h17.4"
        stroke="rgba(125, 211, 252, 0.42)"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      <path
        d="M8.5 14.75h7"
        stroke="#38bdf8"
        strokeWidth="1.55"
        strokeLinecap="round"
        opacity="0.72"
      />
    </svg>
  );
}

export function CodexBrandIcon({ size = 16, className = '', title = 'Codex CLI' }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={`inline-block shrink-0 ${className}`.trim()}
      aria-label={title}
    >
      <path
        fill="#10b981"
        fillRule="evenodd"
        d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"
      />
    </svg>
  );
}

export function AgyBrandIcon({ size = 16, className = '', title = 'AGY CLI' }: IconProps) {
  const uid = useId();
  const maskId = `${uid}-m`;
  const f1 = `${uid}-f1`;
  const f2 = `${uid}-f2`;
  const f3 = `${uid}-f3`;
  const f6 = `${uid}-f6`;
  const f7 = `${uid}-f7`;
  const f8 = `${uid}-f8`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={`inline-block shrink-0 ${className}`.trim()}
      aria-label={title}
    >
      <defs>
        <mask height="23" id={maskId} maskUnits="userSpaceOnUse" width="24" x="0" y="1">
          <path
            d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z"
            fill="#fff"
          />
        </mask>
        <filter colorInterpolationFilters="sRGB" filterUnits="userSpaceOnUse" height="17.587" id={f1} width="19.838" x="-3.288" y="-11.917">
          <feFlood floodOpacity="0" result="BackgroundImageFix" />
          <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
          <feGaussianBlur stdDeviation="1.117" />
        </filter>
        <filter colorInterpolationFilters="sRGB" filterUnits="userSpaceOnUse" height="38.565" id={f2} width="38.9" x="4.251" y="-13.493">
          <feFlood floodOpacity="0" result="BackgroundImageFix" />
          <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
          <feGaussianBlur stdDeviation="5.4" />
        </filter>
        <filter colorInterpolationFilters="sRGB" filterUnits="userSpaceOnUse" height="36.517" id={f3} width="40.955" x="-21.889" y="-10.592">
          <feFlood floodOpacity="0" result="BackgroundImageFix" />
          <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
          <feGaussianBlur stdDeviation="4.591" />
        </filter>
        <filter colorInterpolationFilters="sRGB" filterUnits="userSpaceOnUse" height="34.087" id={f6} width="33.533" x=".981" y="8.758">
          <feFlood floodOpacity="0" result="BackgroundImageFix" />
          <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
          <feGaussianBlur stdDeviation="4.363" />
        </filter>
        <filter colorInterpolationFilters="sRGB" filterUnits="userSpaceOnUse" height="35.276" id={f7} width="35.978" x="-6.143" y="-21.659">
          <feFlood floodOpacity="0" result="BackgroundImageFix" />
          <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
          <feGaussianBlur stdDeviation="3.954" />
        </filter>
        <filter colorInterpolationFilters="sRGB" filterUnits="userSpaceOnUse" height="46.523" id={f8} width="45.114" x="-11.96" y="-.46">
          <feFlood floodOpacity="0" result="BackgroundImageFix" />
          <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
          <feGaussianBlur stdDeviation="3.531" />
        </filter>
      </defs>
      <g mask={`url(#${maskId})`}>
        <rect width="24" height="24" fill="#3186FF" />
        <g filter={`url(#${f1})`}>
          <path d="M-1.018-3.992c-.408 3.591 2.686 6.89 6.91 7.37 4.225.48 7.98-2.043 8.387-5.633.408-3.59-2.686-6.89-6.91-7.37-4.225-.479-7.98 2.043-8.387 5.633z" fill="#FFE432" />
        </g>
        <g filter={`url(#${f2})`}>
          <path d="M15.269 7.747c1.058 4.557 5.691 7.374 10.348 6.293 4.657-1.082 7.575-5.653 6.516-10.21-1.058-4.556-5.691-7.374-10.348-6.292-4.657 1.082-7.575 5.653-6.516 10.21z" fill="#FC413D" />
        </g>
        <g filter={`url(#${f3})`}>
          <path d="M-12.443 10.804c1.338 4.703 7.36 7.11 13.453 5.378 6.092-1.733 9.947-6.95 8.61-11.652C8.282-.173 2.26-2.58-3.833-.848-9.925.884-13.78 6.1-12.443 10.804z" fill="#00B95C" />
        </g>
        <g filter={`url(#${f6})`}>
          <path d="M9.932 27.617c1.04 4.482 5.384 7.303 9.7 6.3 4.316-1.002 6.971-5.448 5.93-9.93-1.04-4.483-5.384-7.304-9.7-6.301-4.316 1.002-6.971 5.448-5.93 9.93z" fill="#3186FF" />
        </g>
        <g filter={`url(#${f7})`}>
          <path d="M2.572-8.185C.392-3.329 2.778 2.472 7.9 4.771c5.122 2.3 11.042.227 13.222-4.63 2.18-4.855-.205-10.656-5.327-12.955-5.122-2.3-11.042-.227-13.222 4.63z" fill="#FBBC04" />
        </g>
        <g filter={`url(#${f8})`}>
          <path d="M-3.267 38.686c-5.277-2.072 3.742-19.117 5.984-24.83 2.243-5.712 8.34-8.664 13.616-6.592 5.278 2.071 11.533 13.482 9.29 19.195-2.242 5.713-23.613 14.298-28.89 12.227z" fill="#3186FF" />
        </g>
      </g>
    </svg>
  );
}

export function ClaudeBrandIcon({ size = 16, className = '', title = 'Claude Code' }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={`inline-block shrink-0 ${className}`.trim()}
      aria-label={title}
    >
      <path
        d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
        fill="#D97757"
        fillRule="nonzero"
      />
    </svg>
  );
}

export function OpenCodeBrandIcon({ size = 16, className = '', title = 'OpenCode' }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 512 512"
      className={`inline-block shrink-0 ${className}`.trim()}
      aria-label={title}
    >
      <path d="M320 224V352H192V224H320Z" fill="#64748b" />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M384 416H128V96H384V416ZM320 160H192V352H320V160Z"
        fill="#f1f5f9"
      />
    </svg>
  );
}

export function PiBrandIcon({ size = 16, className = '', title = 'Pi Agent' }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 800 800"
      className={`inline-block shrink-0 ${className}`.trim()}
      aria-label={title}
    >
      <path fill="#F09082" d="M165.29 165.29H517.36V400H400V282.65H165.29Z" />
      <path fill="#4D9ABF" d="M165.29 282.65H282.65V400H400V517.36H282.65V634.72H165.29Z" />
      <path fill="#F1BE58" d="M517.36 400H634.72V634.72H517.36Z" />
    </svg>
  );
}

export function SandboxBrandIcon({ size = 16, className = '', title = 'Sandbox' }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={`inline-block shrink-0 ${className}`.trim()}
      aria-label={title}
    >
      <path
        stroke="#94a3b8"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="3 2"
        d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"
      />
      <path
        stroke="#94a3b8"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3.27 6.96L12 12.01l8.73-5.05M12 22.08V12"
      />
    </svg>
  );
}

export interface AgentBrandIconProps extends IconProps {
  /** agent.id（如 codex / agy / claude / opencode / pi / sandbox）或名称 */
  agent: string;
}

/**
 * 根据客户端 ID 或名称分发对应的官方品牌 SVG 图标。
 */
export function AgentBrandIcon({ agent, ...props }: AgentBrandIconProps) {
  switch (resolveAgentBrandKey(agent)) {
    case 'agy':
      return <AgyBrandIcon {...props} />;
    case 'claude':
      return <ClaudeBrandIcon {...props} />;
    case 'opencode':
      return <OpenCodeBrandIcon {...props} />;
    case 'pi':
      return <PiBrandIcon {...props} />;
    case 'sandbox':
      return <SandboxBrandIcon {...props} />;
    case 'codex':
    default:
      return <CodexBrandIcon {...props} />;
  }
}
