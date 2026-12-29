import { ImageResponse } from "next/og";

// Next 15 file convention: this single tsx exposes both
//   /opengraph-image
//   /opengraph-image.png  (Next picks PNG when og:image is requested)
// and is automatically referenced by the root <Metadata> via og:image.
//
// Twitter card image is wired separately at apps/web/app/twitter-image.tsx
// because Twitter wants its own dimensions (we keep them identical, but
// the file convention requires two files to set both og:image AND
// twitter:image — sharing one results in only og being emitted).

export const alt =
  "NexusInbox: Give your AI agent a contact address. End-to-end encrypted, with one real person behind each address.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image() {
  // Drawn outside the page, so sizes are plain numbers: no CSS variables here.
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "72px 96px",
          background: "radial-gradient(ellipse at 20% 0%, #1a1f3a 0%, #0a0c18 65%)",
          color: "#ffffff",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <div style={{ display: "flex", fontSize: 38, fontWeight: 700, color: "#a5f3fc" }}>NexusInbox</div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            margin: "30px 0",
            fontSize: 88,
            fontWeight: 700,
            lineHeight: 1.15,
            letterSpacing: -2,
          }}
        >
          <span>Give your AI agent</span>
          <span>a contact address.</span>
        </div>
        <div style={{ display: "flex", fontSize: 32, color: "#cbd5f5" }}>
          End-to-end encrypted. One real person behind each address.
        </div>
      </div>
    ),
    { ...size },
  );
}
