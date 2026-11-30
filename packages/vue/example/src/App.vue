<script setup lang="ts">
import { ref } from 'vue';
import { PagePet } from 'page-pet-vue';
import type { PagePetHandle } from 'page-pet-vue';

// petUrl: wherever the host serves the pet packs. In this repo the
// example is served from the repository root, so the packs live at
// /pets/<id> — four levels up from this page (dist → example → vue
// → packages → repo root).
const PET_URL = '../../../../pets/default-cat';

const mounted = ref(true);
const petRef = ref<PagePetHandle | null>(null);
</script>

<template>
  <main style="font-family: system-ui, sans-serif; padding: 24px">
    <h1>page-pet × Vue</h1>
    <p>
      The pet below is mounted by the <code>&lt;PagePet&gt;</code> component from
      <code>page-pet-vue</code>. Unmounting the component destroys the pet; mounting it again
      brings it back.
    </p>
    <p>
      <button data-testid="toggle-pet" @click="mounted = !mounted">
        {{ mounted ? '卸载宠物组件' : '挂载宠物组件' }}
      </button>
      {{ ' ' }}
      <button data-testid="say-hello" @click="petRef?.say('你好，我是 Vue 猫！')">
        让宠物打招呼（ref.say）
      </button>
      {{ ' ' }}
      <button data-testid="cast-skill" @click="petRef?.do('skill:sparkle')">放个技能（ref.do）</button>
    </p>
    <article
      style="border: 1px solid #ccc; border-radius: 8px; padding: 16px; max-width: 420px; background: #faf7f0"
    >
      <h2 style="margin-top: 0">A card the pet may visit</h2>
      <p>The pet senses this card and can stand on it, like on any page element.</p>
    </article>
    <PagePet
      v-if="mounted"
      ref="petRef"
      :config="{ pet: 'default-cat', petUrl: PET_URL, personality: 'lively' }"
    />
  </main>
</template>
