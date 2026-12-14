// The reserved place for the hosted chat.
//
// The site is static and works without any server. A chat needs a backend
// that holds an API key; none is connected. The entry in the navigation bar
// is therefore shown only when site-config.json names a backend and that
// backend answers that the chat is available. With no backend named, the
// page does not ask anyone anything.

export async function chatAvailable(config, fetchFn) {
  if (!config || typeof config.api_base !== "string" || !config.api_base) return false;
  try {
    const response = await fetchFn(`${config.api_base.replace(/\/+$/, "")}/api/chat/status`,
                                   { credentials: "omit" });
    if (!response.ok) return false;
    const body = await response.json();
    return body !== null && typeof body === "object" && body.available === true;
  } catch {
    return false;                       // unreachable counts as not available
  }
}

export async function initChatEntry() {
  let config = null;
  try {
    // site-config.json sits at the top of the site, one folder above this file.
    const response = await fetch(new URL("../site-config.json", import.meta.url));
    if (response.ok) config = await response.json();
  } catch {
    return;
  }
  if (!config || !config.chat_url) return;
  if (!(await chatAvailable(config, (...args) => fetch(...args)))) return;
  const bar = document.querySelector(".navbar .navbar-collapse") || document.querySelector(".fx-nav");
  if (!bar) return;
  const link = document.createElement("a");
  link.className = "fx-chat-entry";
  link.href = config.chat_url;
  link.textContent = "Ask about a result";
  bar.appendChild(link);
}
