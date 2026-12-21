<script setup lang="ts">
const appName = import.meta.env.VITE_APP_NAME || 'Vue 3.5 + Vite';
</script>

<template>
  <main style="max-width: 960px; margin: 0 auto; padding: 2rem">
    <h1>{{ appName }}</h1>
    <p>Application Vue 3.5 prête pour le développement.</p>
  </main>
</template>
