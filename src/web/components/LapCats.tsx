export function LapCats({ situation }: { situation: string }) {
  if (!/\b(cats?|kitt(?:y|ies)|kittens?|salem|arya)\b/i.test(situation)) return null;

  return (
    <svg
      className="lap-cats"
      width="86"
      height="44"
      viewBox="0 0 86 44"
      role="img"
      aria-label="Salem and Arya"
    >
      <title>Salem and Arya have vetoed getting up.</title>
      <g strokeLinejoin="round" strokeLinecap="round">
        <g transform="translate(2 1) rotate(-5 20 20)">
          <path
            fill="#15151c"
            stroke="#888897"
            strokeWidth="1.3"
            d="M3 17 4 3 15 10Q20 9 25 10L36 3 37 17C44 40-4 40 3 17Z"
          />
          <path fill="#936979" d="m6 8 5 4-5 2Zm28 0-5 4 5 2Z" />
          <path stroke="#d9e490" strokeWidth="2.3" fill="none" d="M9 19q3 4 6 0m10 0q3 4 6 0" />
          <path fill="#d99498" d="M18 23h4l-2 2Z" />
          <path stroke="#838392" d="m8 24-7-1m7 3-6 2m30-4 7-1m-7 3 6 2" />
          <path fill="#bc4349" stroke="#f47b76" d="m20 35-9-4v9l9-4 9 4v-9Z" />
          <rect x="17.5" y="33" width="5" height="5" rx="1.5" fill="#ff9380" />
        </g>
        <g transform="translate(44 3) rotate(7 20 20)">
          <path
            fill="#473932"
            stroke="#a88876"
            strokeWidth="1.3"
            d="M3 17 4 3 15 10Q20 9 25 10L36 3 37 17C44 40-4 40 3 17Z"
          />
          <path
            fill="#e19249"
            d="M4 5 15 10 12 16 5 18 3 23 3 17Zm17 5 5 1 1 4 6 1 4 3q2 8-7 12l-8-6 3-6-5-4Z"
          />
          <path fill="#efaa90" d="m6 8 5 4-5 2Zm28 0-5 4 5 2Z" />
          <path fill="#fff0d7" d="M8 30q6 0 9-9l1-7 4 8q4 7 10 7c-5 6-18 7-24 1Z" />
          <path stroke="#efce88" strokeWidth="2.2" fill="none" d="M9 19q3 4 6 0" />
          <path stroke="#352923" strokeWidth="2.2" fill="none" d="M25 19q3 4 6 0" />
          <path fill="#ae6562" d="M18 23h4l-2 2Z" />
          <path stroke="#ae9481" d="m8 24-7-1m7 3-6 2m30-4 7-1m-7 3 6 2" />
        </g>
      </g>
    </svg>
  );
}
