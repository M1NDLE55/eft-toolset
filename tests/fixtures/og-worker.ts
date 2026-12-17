// A minimal Worker that renders a share image with the same renderer as the quest share images, for
// tests/og-workerd.test.ts. It runs in workerd, where the renderer has broken before while Node didn't.
import { ImageResponse } from "@cf-wasm/og";
import { createElement } from "react";

export default {
  async fetch(request: Request) {
    const font = await request.arrayBuffer();
    const element = createElement("div", { style: { display: "flex", width: 1200, height: 630, fontFamily: "Inter" } }, "Delivery from the Past");
    return ImageResponse.async(element, { width: 1200, height: 630, fonts: [{ name: "Inter", data: font, weight: 400, style: "normal" }] });
  },
};
