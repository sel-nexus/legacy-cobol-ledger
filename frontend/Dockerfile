FROM node:22-alpine AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
ARG VITE_API_BASE_URL=/api/v1
ARG VITE_DEMO_ENABLED=true
ARG VITE_DEMO_EMAIL=demo@ledger.example
ARG VITE_DEMO_PASSWORD=LedgerDemo!2026
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL VITE_DEMO_ENABLED=$VITE_DEMO_ENABLED VITE_DEMO_EMAIL=$VITE_DEMO_EMAIL VITE_DEMO_PASSWORD=$VITE_DEMO_PASSWORD
RUN npm run build

FROM nginx:1.28-alpine
COPY --from=build /build/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/templates/default.conf.template
ENV BACKEND_UPSTREAM=backend:8080
EXPOSE 80
HEALTHCHECK --interval=15s --timeout=5s --retries=5 CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
