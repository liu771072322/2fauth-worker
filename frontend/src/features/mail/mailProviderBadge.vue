<template>
  <span v-if="mailProviders[provider]" class="mail-provider" :class="`mail-provider--${provider}`">
    {{ mailProviders[provider] }}
  </span>
</template>

<script setup>
import { mailProviders } from './mailProviders'
defineProps({ provider: { type: String, required: true } })
</script>

<style scoped>
.mail-provider { display: inline-block; padding: 2px 7px; border-radius: 4px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.mail-provider--qq { color: #145a96; background: #d9edff; }
.mail-provider--163 { color: #9c2c35; background: #fce0e3; }
</style>
