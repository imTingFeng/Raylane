import type { ModelBrand } from "./modelAccent";

export function RaylaneModelIcon({ brand }: { readonly brand: ModelBrand }) {
  return (
    <span className="rl-mico" data-brand={brand} aria-hidden>
      {brand === "gpt" ? (
        <svg viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="8" cy="8" r="2" fill="currentColor" />
        </svg>
      ) : brand === "claude" ? (
        <svg viewBox="0 0 16 16" fill="none">
          <path
            d="M8 2.2v11.6M2.8 5l10.4 6M13.2 5L2.8 11"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      ) : brand === "gemini" ? (
        <svg viewBox="0 0 16 16" fill="none">
          <path
            d="M8 2c.7 3.4 2.6 5.3 6 6-3.4.7-5.3 2.6-6 6-.7-3.4-2.6-5.3-6-6 3.4-.7 5.3-2.6 6-6Z"
            fill="currentColor"
          />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="4.5" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      )}
    </span>
  );
}
