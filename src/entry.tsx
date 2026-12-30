if (/^\/studio(?:\/|$)/.test(location.pathname)) {
  location.replace("/");
} else {
  import("./Portal");
}
