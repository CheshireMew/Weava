// Register the process-wide HTTP lifetime before the adapter starts listening,
// including its static responses and the first request that lazily loads SSR.
import '@weava/core/http-runtime';
export * from '@astrojs/node/server.js';
