import React from "react";
export function Art({ i }) {
  return (
    <svg
      className="art"
      viewBox="0 0 106 86"
      stroke="#452d22"
      strokeWidth="2.4"
      strokeLinejoin="round"
      strokeLinecap="round"
      fill="none"
      aria-hidden="true"
    >
      {!i ? (
        <g transform="rotate(-7 53 43)">
          <path
            d="M16 43q3-18 16-16 9-14 20-4 13-6 20 8 13-4 16 12"
            fill="#ffbd38"
          />
          <path d="M25 38q3-8 12-6t11 5m-10-9q7-7 16 3t17 4m-17-8q5-4 11 2M29 41q5-6 12 0" />
          <path d="M62 39 94 10M69 40 99 20" strokeWidth="4" />
          <path d="M11 42h82q-5 31-41 32Q20 74 11 42" fill="#fa7142" />
          <path d="M15 51h74M37 72v5h31v-5" fill="#fff1d9" />
          <path d="M38 59v3m25-3v3m-17 1q4 5 9 0M16 22l-6-7m17 2-2-9" />
        </g>
      ) : i === 1 ? (
        <g transform="rotate(9 54 44)">
          <rect x="18" y="28" width="68" height="42" rx="7" fill="#60ad72" />
          <path d="M26 35 38 7 83 21 72 46Z" fill="#a4de94" />
          <path d="M35 34l6-19 32 11-5 12" stroke="#458960" />
          <rect x="18" y="34" width="69" height="41" rx="7" fill="#87cf89" />
          <path
            d="M87 45H71a9 9 0 0 0 0 18h16q5 0 5-5v-8q0-5-5-5"
            fill="#fff7da"
          />
          <circle cx="73" cy="54" r="2" fill="#432b20" />
          <circle cx="32" cy="36" r="18" fill="#ffc544" />
          <path d="M26 28h12m-12 5h12m-7-5q10 7-4 10l9 7M85 11l5-7m0 15 9-3" />
        </g>
      ) : (
        <g>
          <path d="M9 74q1-24 26-24t26 24Z" fill="#ffa441" />
          <path d="M51 75q0-25 23-25t25 25Z" fill="#ab96ee" />
          <path d="M29 21Q19 8 34 6q13-2 12 15" fill="#4b322a" />
          <circle cx="34" cy="36" r="20" fill="#ffcf9d" />
          <circle cx="73" cy="38" r="18" fill="#ffcf9d" />
          <path
            d="M14 39q-3-25 20-25 21 0 20 23-14-3-19-13-9 12-21 15M55 36q-1-20 20-19t16 22l-8-10q-19 7-28 7"
            fill="#583b31"
          />
          <path d="M28 38v2m13-2v2m-10 5q4 4 7 0m29-6v2m12-2v2m-9 5q3 3 6 0" />
          <path
            d="M56 16Q42 6 52 4q4-1 5 4 7-8 9 0Z"
            stroke="#ea582c"
            fill="#ff795a"
          />
        </g>
      )}
    </svg>
  );
}
