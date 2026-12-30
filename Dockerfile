# Local development image. Pin base digest and run `next build` + `next start` in production.
FROM node:24-alpine

WORKDIR /app
RUN chown node:node /app

USER node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY --chown=node:node app ./app
COPY --chown=node:node convex ./convex
COPY --chown=node:node next.config.ts proxy.ts tsconfig.json ./

ENV NEXT_TELEMETRY_DISABLED=1
EXPOSE 3000

CMD ["npm", "run", "dev", "--", "--hostname", "0.0.0.0", "--port", "3000"]
