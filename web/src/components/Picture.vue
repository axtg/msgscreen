<script setup lang="ts">
import { computed } from 'vue';

// The send page's drawn pictures and icons. Colours come from the page's custom properties; a parent can recolour
// a picture with --pic-ink and --pic-paper. Other attributes (data-testid, class) land on the <svg>.
export type PictureName =
  | 'backspace'
  | 'listen'
  | 'listen-off'
  | 'send'
  | 'again'
  | 'cannot-speak'
  | 'on-its-way'
  | 'picked-up'
  | 'dead-link'
  | 'offline'
  | 'loading';

const props = defineProps<{
  name: PictureName;
  /** Spoken by screen readers; without it the picture is hidden from them. */
  label?: string;
}>();

const a11y = computed(() => (props.label ? { role: 'img', 'aria-label': props.label } : { 'aria-hidden': 'true' as const }));
</script>

<template>
  <svg
    v-if="name === 'backspace'"
    viewBox="0 0 48 48"
    v-bind="a11y"
  >
    <path class="ink-fill" d="M17 10h23a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H17L4 24z" />
    <path class="paper-stroke" d="M24 18l12 12M36 18L24 30" />
  </svg>
  <svg
    v-else-if="name === 'listen' || name === 'listen-off'"
    class="speaker"
    viewBox="0 0 48 48"
    v-bind="a11y"
  >
    <path class="ink-fill" d="M6 18h8l12-10v32L14 30H6z" />
    <path v-if="name === 'listen-off'" class="ink-stroke" d="M32 18l10 12M42 18L32 30" />
    <template v-else>
      <path class="ink-stroke wave-1" d="M32 17a10 10 0 0 1 0 14" />
      <path class="ink-stroke wave-2" d="M37 12a17 17 0 0 1 0 24" />
    </template>
  </svg>
  <svg
    v-else-if="name === 'send'"
    viewBox="0 0 48 48"
    v-bind="a11y"
  >
    <path class="ink-fill" d="M4 22L44 6 34 42l-10-13z" />
    <path class="paper-fill" d="M24 29l20-23-26 19z" />
  </svg>
  <svg
    v-else-if="name === 'again'"
    viewBox="0 0 48 48"
    v-bind="a11y"
  >
    <path class="ink-stroke" d="M38 26a14 14 0 1 1-4-10" />
    <path class="ink-fill" d="M40 6v14H26z" />
  </svg>
  <svg
    v-else-if="name === 'cannot-speak'"
    viewBox="0 0 96 64"
    v-bind="a11y"
  >
    <path class="ink-fill" d="M10 24h12l16-13v42L22 40H10z" />
    <path class="z" d="M52 14h12l-12 14h12M70 30h9l-9 10h9M82 44h6l-6 7h6" />
  </svg>
  <svg
    v-else-if="name === 'on-its-way'"
    class="on-its-way"
    viewBox="0 0 200 140"
    v-bind="a11y"
  >
    <path class="trail" d="M14 118c30-6 44-30 74-30s34-22 52-40" />
    <g class="plane">
      <path class="ink-fill" d="M112 56l78-36-24 82-22-28z" />
      <path class="sun-fill" d="M144 74l46-54-58 44z" />
    </g>
  </svg>
  <svg
    v-else-if="name === 'picked-up'"
    class="picked-up"
    viewBox="0 0 200 140"
    v-bind="a11y"
  >
    <!-- An opened letter with the heart rising out: received, without looking like the screen itself. -->
    <path class="flap" d="M40 76l60-40 60 40" />
    <path class="sun-fill heart" d="M100 30c-10-16-34-10-30 8 3 12 18 20 30 30 12-10 27-18 30-30 4-18-20-24-30-8z" />
    <path class="ink-fill" d="M40 76h120v52H40z" />
    <path class="paper-stroke" d="M40 76l60 30 60-30" />
  </svg>
  <svg
    v-else-if="name === 'dead-link'"
    viewBox="0 0 200 140"
    v-bind="a11y"
  >
    <rect class="chain" x="22" y="52" width="72" height="36" rx="18" transform="rotate(-12 58 70)" />
    <rect class="chain" x="106" y="52" width="72" height="36" rx="18" transform="rotate(12 142 70)" />
    <path class="spark" d="M100 30v14M84 36l6 10M116 36l-6 10M100 110v-14" />
  </svg>
  <svg
    v-else-if="name === 'loading'"
    class="loading"
    viewBox="0 0 200 140"
    v-bind="a11y"
  >
    <circle class="soft-fill" cx="70" cy="70" r="11" />
    <circle class="soft-fill" cx="100" cy="70" r="11" />
    <circle class="soft-fill" cx="130" cy="70" r="11" />
  </svg>
  <svg
    v-else
    viewBox="0 0 200 140"
    v-bind="a11y"
  >
    <path class="ink-fill" d="M56 110a26 26 0 0 1 2-52 36 36 0 0 1 68-10 28 28 0 0 1 18 62z" />
    <path class="paper-stroke" d="M84 82h32" />
  </svg>
</template>

<style scoped>
svg {
  display: block;
}
.ink-fill { fill: var(--pic-ink, var(--ink)); }
.paper-fill { fill: var(--pic-paper, var(--paper)); }
.sun-fill { fill: var(--sun); }
.soft-fill { fill: var(--soft); }
.ink-stroke, .paper-stroke {
  fill: none;
  stroke-width: 4.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ink-stroke { stroke: var(--pic-ink, var(--ink)); }
.paper-stroke { stroke: var(--paper); }
.z {
  fill: none;
  stroke: var(--sky);
  stroke-width: 4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.trail {
  fill: none;
  stroke: var(--soft);
  stroke-width: 5;
  stroke-linecap: round;
  stroke-dasharray: 2 12;
}
.flap { fill: var(--surface); stroke: var(--ink); stroke-width: 4; stroke-linejoin: round; }
.chain { fill: none; stroke: var(--ink); stroke-width: 10; }
.spark { fill: none; stroke: var(--sun); stroke-width: 5; stroke-linecap: round; }

/* The speaker's waves blink while it speaks (the parent sets is-speaking on the picture). */
.speaker.is-speaking .wave-1 { animation: blink 900ms ease-in-out infinite; }
.speaker.is-speaking .wave-2 { animation: blink 900ms ease-in-out -300ms infinite; }
.on-its-way .plane { animation: glide 2.4s ease-in-out infinite; transform-origin: 150px 60px; }
.picked-up .heart { animation: rise 900ms ease-out both; }
/* Quiet: the dots only fade in turn, starting after a moment so a fast load shows nothing moving. */
.loading circle { opacity: 0.35; animation: blink 1200ms ease-in-out 400ms infinite; }
.loading circle:nth-child(2) { animation-delay: 600ms; }
.loading circle:nth-child(3) { animation-delay: 800ms; }

@keyframes blink { 0%, 100% { opacity: 0.25; } 50% { opacity: 1; } }
@keyframes glide { 0%, 100% { transform: translate(0, 0); } 50% { transform: translate(6px, -8px); } }
@keyframes rise { from { transform: translateY(24px); opacity: 0; } }

@media (prefers-reduced-motion: reduce) {
  * { animation: none !important; }
}
</style>
