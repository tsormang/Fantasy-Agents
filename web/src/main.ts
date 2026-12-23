import "./polyfills";
import { startDemo } from "./demo";
import { api, el } from "./dom";
import { restoreLocalEnemySettings } from "./settings-file";
import { alternateModePath, mode, modePath, modeSwitchLabel, modeSwitchTitle, path, world } from "./mode";
import { type Member, adminPage, connectModal, joinPage, landingPage } from "./pages";
import { Store, connect } from "./store";

const root = document.getElementById("app")!;
const query = new URLSearchParams(location.search);
let graphics: typeof import("./graphics-lite");

function battlefield(store: Store, actions: HTMLElement[] = []): void {
  root.replaceChildren();
  const settings = el("button", { class: "quiet", type: "button", textContent: "Settings" });
  settings.setAttribute("aria-haspopup", "dialog");
  settings.onclick = () => void import("./settings").then(({ settingsModal }) => settingsModal(root));
  actions.push(settings);
  actions.push(
    el("a", {
      class: "btn quiet",
      href: alternateModePath(),
      textContent: modeSwitchLabel(),
      title: modeSwitchTitle(),
    }),
  );
  graphics.mount(root, store, actions);
}

async function loadGraphics(): Promise<typeof import("./graphics-lite")> {
  if (mode === "lite") return import("./graphics-lite");
  if (mode === "arena") return import("./graphics-arena");
  if (mode === "world") return import("./graphics-world");
  return import("./graphics");
}

async function main(): Promise<void> {
  await restoreLocalEnemySettings();
  graphics = await loadGraphics();
  graphics.loadSkins();
  if (query.has("demo")) {
    const store = new Store();
    if (world) (await import("./world/demo")).startWorldDemo(store);
    else startDemo(store);
    battlefield(store);
    return;
  }

  const join = path.match(/^\/join\/([\w-]+)$/);
  if (join) return joinPage(root, join[1]);

  const watch = path.match(/^\/watch\/([\w-]+)$/);
  if (watch) {
    const store = new Store();
    store.saves = "view";
    connect(store, watch[1], world);
    battlefield(store);
    store.onChange(() => {
      if (store.denied && !root.querySelector(".modal")) {
        root.append(el("div", { class: "modal" }, el("div", { class: "box" }, el("p", { textContent: "This spectator link is not valid any more." }))));
      }
    });
    return;
  }

  let me: Member;
  try {
    me = (await api<{ member: Member }>("/me")).member;
  } catch {
    return landingPage(root);
  }

  if (path === "/admin") return adminPage(root, me);

  const store = new Store();
  store.memberId = me.id;
  store.saves = me.role === "owner" ? "manage" : "view";
  connect(store, undefined, world);
  const connectBtn = el("button", { textContent: "Connect PC" });
  connectBtn.onclick = () => void connectModal(root);
  const actions: HTMLElement[] = [connectBtn];
  const editBtn = el("button", { class: "quiet", textContent: "Edit agents" });
  editBtn.onclick = () => void connectModal(root, "edit");
  actions.push(editBtn);
  if (me.role === "owner") actions.push(el("a", { class: "btn quiet", href: modePath("/admin"), textContent: "Council" }));
  const out = el("button", { class: "quiet", textContent: "Leave" });
  out.title = `Signed in as ${me.name}`;
  out.onclick = async () => {
    await api("/logout", "POST");
    location.href = modePath("/");
  };
  actions.push(out);
  battlefield(store, actions);
  if (query.has("connect")) void connectModal(root);
}

void main().then(() => window.dispatchEvent(new Event("fantasy-ready")));
