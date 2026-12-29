import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Race Predictor",
    short_name: "Race Predictor",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#151c29",
    theme_color: "#151c29",
    icons: [
      {
        src: "/racepredictor-navy-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/racepredictor-navy-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
