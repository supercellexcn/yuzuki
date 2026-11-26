import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import { vContrast } from './composables/useLocalContrast'
import 'element-plus/dist/index.css'
import App from './App.vue'
import { router } from './router'
import { longpress } from './directives/longpress'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.use(ElementPlus)
app.directive('contrast', vContrast)
app.directive('longpress', longpress)
app.mount('#app')
