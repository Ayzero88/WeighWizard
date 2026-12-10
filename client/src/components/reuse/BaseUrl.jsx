const host = window.location.hostname;
const secure = window.location.protocol === "https:";

export const BaseUrl = `${secure ? "https" : "http"}://${host}:8080`;
// Read the token at connect time, not at import time: login stores it after load.
export const getWsUrl = () => {
  const token = localStorage.getItem("wt");
  const base = `${secure ? "wss" : "ws"}://${host}:8080/ws/weight`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
};
