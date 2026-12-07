module.exports = {
  apps: [
    {
      name: "kingsauto-api",
      cwd: __dirname,
      script: "apps/api/dist/main.js",
      env_file: ".env",
      env: {
        NODE_ENV: "production",
        PORT: 4000
      }
    },
    {
      name: "kingsauto-web",
      cwd: __dirname,
      script: "npm",
      args: "run start -w @kingsauto/web -- -p 3000",
      env_file: ".env",
      env: {
        NODE_ENV: "production",
        PORT: 3000
      }
    }
  ]
};

