// Offline cache (GDD §16). The build (vite.config.ts → precache) replaces CACHE_VERSION with the package
// version and a hash of the built files, so old clinical content is never served after an update, and
// writes precache.json: every built file, cached at install so the app and the scene work offline (UI-06).
const CACHE_VERSION = "bhk-v0.5.2-1cc9e32593";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg"];

/** Only this app's caches are ours to delete (another app on the same origin keeps its own; A-05). */
const CACHE_PREFIX = "bhk-";

// Install is all or nothing (A-04): if the file list or any file cannot be fetched, the
// install fails, the previous worker and its complete cache stay in charge, and the browser tries again
// on a later visit. A half-filled cache must never replace a complete one, because activation deletes the
// old cache and the missing parts (e.g. the scene) would then be gone offline without any sign.
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const res = await fetch("./precache.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(`precache.json: ${res.status}`);
      const built = await res.json();
      // only this app's own files, as relative paths (never another origin)
      if (!Array.isArray(built) || built.length === 0 || !built.every((f) => typeof f === "string" && f.startsWith("./"))) throw new Error("precache.json: invalid list");
      const cache = await caches.open(CACHE_VERSION);
      try {
        await cache.addAll([...SHELL, ...built]);
      } catch (e) {
        await caches.delete(CACHE_VERSION);
        throw e;
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;

  // Network-first for the page itself so a new release is picked up; cache-first for hashed assets.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // only a real page replaces the offline copy: a 404/500 answer must not become the app (SH-04)
          if (res.ok && (res.headers.get("content-type") ?? "").includes("text/html")) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put("./index.html", copy));
          }
          return res;
        })
        .catch(() => caches.match("./index.html")),
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          // Never keep a page in place of a script/style/image: a host that answers a missing file with
          // the page would otherwise poison this cache for good (the scene would never load again).
          const type = res.headers.get("content-type") ?? "";
          if (res.ok && !type.includes("text/html")) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
