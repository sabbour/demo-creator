import type { PrototypeInteractionManifestV1 } from "../src/shared/prototype-stage.js";

export const stageFixtureManifest = {
  schemaVersion: 1,
  initialScreenId: "home",
  screens: [
    { screenId: "home", controls: [{ target: "open", kind: "click" }] },
    { screenId: "details", controls: [{ target: "name", kind: "type" }] },
  ],
  interactions: [
    { interactionId: "open", screenId: "home", target: "open", kind: "click", destinationScreenId: "details" },
    { interactionId: "name", screenId: "details", target: "name", kind: "type",
      input: { type: "string", required: true } },
  ],
} satisfies PrototypeInteractionManifestV1;

export const stageFixtureSource = `
import React, { useState } from "react";
import { ResourceList } from "pack:sample-pack:consumer/resource-list.tsx";
export default function App() {
  const [screen, setScreen] = useState("home");
  const [name, setName] = useState("");
  return <main data-prototype-screen={screen}>
    {screen === "home"
      ? <ResourceList onOpen={() => setScreen("details")} />
      : <><h1>Details</h1><input data-prototype-target="name" data-prototype-interaction="name"
          value={name} onChange={event => setName(event.target.value)} />
        <output>{name}</output></>}
  </main>;
}`;

export const stageFixtureDelayedSource = stageFixtureSource.replace(
  '() => setScreen("details")',
  '() => setTimeout(() => setScreen("details"), 200)',
);

export const stageFixturePack = `
import React from "react";
export function ResourceList({onOpen}) {
  return <><h1>Resources</h1><button data-prototype-target="open" data-prototype-interaction="open"
    onClick={onOpen}>Open details</button></>;
}`;
