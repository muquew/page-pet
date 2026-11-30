import { useRef, useState } from 'react';
import { PagePet } from 'page-pet-react';
import type { PagePetHandle } from 'page-pet-react';

// petUrl: wherever the host serves the pet packs. In this repo the
// example is served from the repository root, so the packs live at
// /pets/<id> — four levels up from this page (dist → example → react
// → packages → repo root).
const PET_URL = '../../../../pets/default-cat';

export function App() {
  const [mounted, setMounted] = useState(true);
  const petRef = useRef<PagePetHandle>(null);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24 }}>
      <h1>page-pet × React</h1>
      <p>
        The pet below is mounted by the <code>&lt;PagePet&gt;</code> component under React
        StrictMode (development build: effects mount, clean up, and mount again — exactly one
        pet survives).
      </p>
      <p>
        <button data-testid="toggle-pet" onClick={() => setMounted((m) => !m)}>
          {mounted ? '卸载宠物组件' : '挂载宠物组件'}
        </button>{' '}
        <button data-testid="say-hello" onClick={() => petRef.current?.say('你好，我是 React 猫！')}>
          让宠物打招呼（ref.say）
        </button>{' '}
        <button data-testid="cast-skill" onClick={() => petRef.current?.do('skill:sparkle')}>
          放个技能（ref.do）
        </button>
      </p>
      <article
        style={{
          border: '1px solid #ccc',
          borderRadius: 8,
          padding: 16,
          maxWidth: 420,
          background: '#faf7f0',
        }}
      >
        <h2 style={{ marginTop: 0 }}>A card the pet may visit</h2>
        <p>The pet senses this card and can stand on it, like on any page element.</p>
      </article>
      {mounted && <PagePet ref={petRef} pet="default-cat" petUrl={PET_URL} personality="lively" />}
    </main>
  );
}
