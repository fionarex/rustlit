import { defineConfig } from "vite";

const projectRoutes = {
  name: "project-routes",
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      if (/^\/p\/[^/?]+\/?(\?|$)/.test(request.url))
        request.url = "/editor.html";
      next();
    });
  },
};

export default defineConfig({
  plugins: [projectRoutes],
  build: {
    rolldownOptions: {
      input: {
        main: "index.html",
        editor: "editor.html",
        login: "login.html",
        settings: "settings.html",
      },
    },
  },
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:3000",
      },
      "/socket.io": {
        target: "http://localhost:3000",
        ws: true,
      },
    },
  },
});
