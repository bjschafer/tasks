import { useId } from "react";

const HEAD = "M3 17 4 3 15 10Q20 9 25 10L36 3 37 17C44 40-4 40 3 17Z";
const WHISKERS = "m8 25-7-1m7 3-6 2m30-4 7-1m-7 3 6 2";

export function LapCats({ situation }: { situation: string }) {
  const clip = useId();
  if (!/\b(cats?|kitt(?:y|ies)|kittens?|salem|arya)\b/i.test(situation)) return null;
  return (
    <svg
      className="lap-cats"
      width="104"
      height="53"
      viewBox="0 0 86 44"
      role="img"
      aria-label="Salem and Arya"
    >
      <title>Salem and Arya have vetoed getting up.</title>
      <clipPath id={clip}>
        <path d={HEAD} />
      </clipPath>
      <g strokeLinejoin="round" strokeLinecap="round">
        <g transform="translate(2 1) rotate(-4 20 20)">
          <path fill="#141418" stroke="#7d7d8c" strokeWidth="1.3" d={HEAD} />
          <path fill="#3c3038" d="m6 8 5 4-5 2Zm28 0-5 4 5 2Z" />
          <circle cx="13.5" cy="19" r="4.3" fill="#b9bd8a" />
          <circle cx="26.5" cy="19" r="4.3" fill="#b9bd8a" />
          <circle cx="13.7" cy="18.2" r="3.3" fill="#050507" />
          <circle cx="26.3" cy="18.2" r="3.3" fill="#050507" />
          <circle cx="14.9" cy="16.6" r="1.1" fill="#fff" />
          <circle cx="27.5" cy="16.6" r="1.1" fill="#fff" />
          <path fill="#2c2228" d="M18.4 24h3.2L20 25.8Z" />
          <path stroke="#7d7d8c" strokeWidth="0.8" fill="none" d={WHISKERS} />
          <path
            fill="#f3b72e"
            stroke="#c48a14"
            strokeWidth="0.8"
            d="m20 36-8-4.5v9l8-4.5 8 4.5v-9Z"
          />
          <circle cx="15" cy="34" r="0.9" fill="#e4577a" />
          <circle cx="14.5" cy="38" r="0.9" fill="#4fa3d8" />
          <circle cx="25" cy="33.8" r="0.9" fill="#4fa3d8" />
          <circle cx="25.6" cy="37.6" r="0.9" fill="#e4577a" />
          <rect x="18" y="34" width="4" height="4" rx="1.3" fill="#e5a11f" />
        </g>
        {/* Arya: tortoiseshell, orange blaze, white chin and socks, green side-eye. */}
        <g transform="translate(44 1) rotate(5 20 20)">
          <ellipse cx="13" cy="36" rx="3.6" ry="2.4" fill="#f3eee4" stroke="#9a7a66" />
          <ellipse cx="27" cy="36" rx="3.6" ry="2.4" fill="#f3eee4" stroke="#9a7a66" />
          <path
            stroke="#9a7a66"
            strokeWidth="0.6"
            d="M12 36.4v1.6m2-1.6v1.6m12-1.6v1.6m2-1.6v1.6"
          />
          <path fill="#1d1512" d={HEAD} />
          <g clipPath={`url(#${clip})`}>
            <path
              fill="#c9773a"
              d="M14 9Q20 7 25 9.5L23.5 15Q22 19 21.2 24L18.8 24Q18 18.5 16.5 15Q15 13 14 9Z"
            />
            <path fill="#d58a45" d="M0 18Q7 16 10.5 22Q12 26 9 30L0 32Z" />
            <path fill="#a9602f" d="M26 9 36 2 40 14Q33 14 28 12Z" />
            <path fill="#7a4527" d="M28 24Q33 21 37.5 25L37.5 31Q33 32.5 30 29.5Q27 27 28 24Z" />
            <g fill="#b06a35">
              <circle cx="31" cy="26" r="0.8" />
              <circle cx="34" cy="28.6" r="0.7" />
              <circle cx="7" cy="12" r="1.2" />
              <circle cx="9.5" cy="9.8" r="0.7" />
            </g>
            <ellipse cx="20" cy="31.8" rx="3.8" ry="2.3" fill="#f3eee4" />
          </g>
          <path fill="none" stroke="#9a7a66" strokeWidth="1.3" d={HEAD} />
          <path fill="#8a5a58" d="m6 8 5 4-5 2Zm28 0-5 4 5 2Z" />
          <path
            fill="#b3c862"
            d="M9.8 19.6Q13.5 15.6 17.2 19.6Q13.5 23 9.8 19.6ZM22.8 19.6Q26.5 15.6 30.2 19.6Q26.5 23 22.8 19.6Z"
          />
          <ellipse cx="12.7" cy="19.6" rx="1.3" ry="2.1" fill="#0b0806" />
          <ellipse cx="25.7" cy="19.6" rx="1.3" ry="2.1" fill="#0b0806" />
          <path
            stroke="#1d1512"
            strokeWidth="1.3"
            fill="none"
            d="M9.4 18.4Q13.5 16.4 17.6 18.6M22.4 18.6Q26.5 16.4 30.6 18.4"
          />
          <path fill="#4a2c24" d="M18.4 24h3.2L20 25.8Z" />
          <path stroke="#4a2c24" strokeWidth="0.8" fill="none" d="M20 25.8v1.3m-2 .6q2 1 4 0" />
          <path stroke="#e9e3d8" strokeWidth="0.8" fill="none" d={WHISKERS} />
        </g>
      </g>
    </svg>
  );
}
