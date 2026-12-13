# The After Round 1 API for Cloudflare Containers (backend/cloudflare/wrangler.jsonc builds it; context = backend/).
#
# One image holds everything the API needs: the API itself, PostgreSQL 16 and Redis. Cloudflare Containers have no persistent
# disk, so start.sh restores the database (and admin uploads) from R2 through the Worker before the API starts, and saves them
# back every few minutes and on shutdown. Redis is a cache only (leaderboards rebuild from PostgreSQL at startup).

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY src/AfterRound1.Rules/AfterRound1.Rules.csproj src/AfterRound1.Rules/
COPY src/AfterRound1.Api/AfterRound1.Api.csproj src/AfterRound1.Api/
RUN dotnet restore src/AfterRound1.Api/AfterRound1.Api.csproj
COPY src/ src/
RUN dotnet publish src/AfterRound1.Api/AfterRound1.Api.csproj -c Release -o /app/publish --no-restore /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends postgresql-16 postgresql-client-16 redis-server curl ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV ASPNETCORE_ENVIRONMENT=Production \
    ASPNETCORE_HTTP_PORTS=8080
COPY --from=build /app/publish .
COPY cloudflare/container/start.sh /usr/local/bin/start.sh
RUN chmod +x /usr/local/bin/start.sh && mkdir -p /app/data/uploads && chown -R app:app /app/data
EXPOSE 8080
# start.sh runs as root to start PostgreSQL and Redis, then runs the API as the image's non-root "app" user.
ENTRYPOINT ["/usr/local/bin/start.sh"]
