import { createApp } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import App from './App.vue';
import EmojiSend from './views/EmojiSend.vue';
import Landing from './views/Landing.vue';
import Probe from './views/Probe.vue';
import './style.css';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/s', component: EmojiSend },
    { path: '/probe', component: Probe },
    { path: '/probe/p/:name', component: Probe },
    { path: '/:pathMatch(.*)*', component: Landing },
  ],
});

createApp(App).use(router).mount('#app');
