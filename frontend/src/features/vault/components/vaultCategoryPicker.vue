<template>
  <el-select v-model="selection" multiple filterable clearable :placeholder="$t('vault.categories_placeholder')"
    style="width: 100%">
    <el-option v-for="name in options" :key="name" :label="name" :value="name" />
  </el-select>
</template>

<script setup>
defineProps({ options: { type: Array, required: true } })
const selection = defineModel({ type: Array, required: true })
</script>
