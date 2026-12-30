import type { PrototypeInteractionManifestV1 } from "../src/shared/prototype-stage.js";

export const stageFixtureManifest = {
  schemaVersion: 1,
  initialScreenId: "home",
  screens: [
    { screenId: "home", controls: [{ target: "open", kind: "click" }] },
    { screenId: "details", controls: [{ target: "name", kind: "type" }, { target: "other", kind: "type" },
      { target: "choice", kind: "select" }] },
  ],
  interactions: [
    { interactionId: "open", screenId: "home", target: "open", kind: "click", destinationScreenId: "details" },
    { interactionId: "name", screenId: "details", target: "name", kind: "type",
      input: { type: "string", required: true } },
    { interactionId: "other", screenId: "details", target: "other", kind: "type",
      input: { type: "string", required: true } },
    { interactionId: "choice", screenId: "details", target: "choice", kind: "select",
      input: { type: "string", required: true, enum: ["first", "second"] } },
  ],
} satisfies PrototypeInteractionManifestV1;

export const stageFixtureSource = `
import React, { useState } from "react";
import { ResourceList } from "pack:sample-pack:consumer/resource-list.tsx";
export default function App() {
  const [screen, setScreen] = useState("home");
  const [name, setName] = useState("");
  const [other, setOther] = useState("");
  const [choice, setChoice] = useState("first");
  return <main data-prototype-screen={screen}>
    {screen === "home"
      ? <ResourceList onOpen={() => setScreen("details")} />
      : <><h1>Details</h1><input data-prototype-target="name" data-prototype-interaction="name"
          value={name} onChange={event => setName(event.target.value)} />
        <input data-prototype-target="other" data-prototype-interaction="other"
          value={other} onChange={event => setOther(event.target.value)} />
        <select data-prototype-target="choice" data-prototype-interaction="choice"
          value={choice} onChange={event => setChoice(event.target.value)}>
          <option value="first">First</option><option value="second">Second</option></select>
        <output>{name}</output><output>{other}</output></>}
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
