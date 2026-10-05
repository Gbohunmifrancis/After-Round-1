# After Round 1 API (.NET 10). Build from the backend/ directory:
#   docker build -t after-round-1-api backend
#   docker run -p 8080:8080 -e DATABASE_URL=postgres://... -e REDIS_URL=redis://... -e AUTH_SECRET=... \
#     -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... -e BACHS_API_KEY=sk_sandbox_... -e BACHS_WEBHOOK_SECRET=... \
#     -v uploads:/app/data/uploads after-round-1-api
# Or `docker compose up -d --build` from the repo root (Caddy + API + PostgreSQL + Redis). Migrations are applied at startup.
# Secrets are never baked into the image; they are passed as runtime environment variables (see .env.example and docs/bachs-integration-notes.md).

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
# Restore first so the dependency layer is cached across source changes.
COPY src/AfterRound1.Rules/AfterRound1.Rules.csproj src/AfterRound1.Rules/
COPY src/AfterRound1.Api/AfterRound1.Api.csproj src/AfterRound1.Api/
RUN dotnet restore src/AfterRound1.Api/AfterRound1.Api.csproj
COPY src/ src/
RUN dotnet publish src/AfterRound1.Api/AfterRound1.Api.csproj -c Release -o /app/publish --no-restore /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
ENV ASPNETCORE_ENVIRONMENT=Production \
    ASPNETCORE_HTTP_PORTS=8080
COPY --from=build /app/publish .
# Admin uploads are written under ./data (Content:UploadsPath); give the non-root user a writable directory.
RUN mkdir -p /app/data/uploads && chown -R "$APP_UID" /app/data
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "AfterRound1.Api.dll"]
