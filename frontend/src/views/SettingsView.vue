<template>
  <div class="settings" @focusout="onSettingsFocusOut" @mouseleave.capture="onSettingsMouseLeave">
    <div class="settings-head" v-contrast>
      <h2>应用设置</h2>
      <button
        type="button"
        class="save-chip"
        :disabled="saving"
        title="立即保存设置"
        @click="save()"
      >
        {{ saving ? '保存中…' : '保存设置' }}
      </button>
    </div>

    <div class="settings-shell">
      <!-- 桌面：左侧竖排分区导航；窄屏：顶部横滑分区签 -->
      <nav class="settings-nav" aria-label="设置分区">
        <button
          v-for="s in SETTINGS_SECTIONS"
          :key="s.id"
          type="button"
          class="nav-item"
          :class="{ active: activeSection === s.id }"
          @click="goSection(s.id)"
        >
          {{ s.label }}
        </button>
      </nav>

      <div class="settings-body">
        <!-- 1. 媒体库与扫描 -->
        <section
          id="sec-media"
          v-show="!isMobile || activeSection === 'media'"
          class="settings-section span-2"
        >
          <div class="card" v-contrast.surface>
            <div class="card-head">
              <div class="card-title">媒体库与扫描</div>
              <div class="card-desc">源路径、扫描范围与并发；扫描任务状态就地显示在本卡底部。</div>
            </div>

            <div class="field">
              <div class="field-label">ASMR 源路径</div>
              <div class="paths">
                <div v-for="(p, i) in paths" :key="i" class="path-row">
                  <el-input v-model="paths[i]" placeholder="/path/to/asmr" />
                  <el-button @click="paths.splice(i, 1)" type="danger" plain>删除</el-button>
                </div>
                <el-button @click="paths.push('')" size="small">+ 添加源路径</el-button>
              </div>
              <div class="hint">支持配置多个源路径；路径须在 Docker 中以只读卷挂载到容器内同一位置。</div>
            </div>

            <div class="setting-row">
              <div class="setting-label">
                <div>扫描层级深度</div>
                <div class="hint">0 表示只扫描源路径直接子目录；每 +1 多下钻一层。</div>
              </div>
              <el-input-number v-model="scanDepth" :min="0" :max="20" />
            </div>

            <div class="setting-row">
              <div class="setting-label">
                <div>扫描并发数</div>
                <div class="hint">
                  同时并发抓取 DLsite 的作品数量，默认 5。数值越大越快，但更可能被 DLsite 限流。
                </div>
              </div>
              <el-input-number v-model="scanConcurrency" :min="1" :max="20" />
            </div>

            <div class="actions">
              <el-button type="primary" :loading="scanning" @click="doScan">立即扫描</el-button>
              <el-button v-if="scanJob?.status === 'running' && !scanJob.paused" @click="doPause">
                暂停
              </el-button>
              <el-button
                v-if="scanJob?.status === 'running' && scanJob.paused"
                type="warning"
                @click="doResume"
                >继续</el-button
              >
            </div>

            <div v-if="scanJob && scanJob.status !== 'idle'" class="job-block">
              <div class="job-title">扫描进度</div>
              <div class="status-line">
                <el-tag
                  :type="
                    scanJob.status === 'error'
                      ? 'danger'
                      : scanJob.status === 'done'
                        ? 'success'
                        : 'primary'
                  "
                >
                  {{ scanJob.status }}
                </el-tag>
                <el-tag v-if="scanJob.status === 'running' && scanJob.paused" type="warning"
                  >已暂停</el-tag
                >
                <span v-if="scanJob.status === 'running'" class="current">
                  {{ scanJob.done }}/{{ scanJob.total }} — {{ scanJob.current }}
                </span>
              </div>
              <el-progress
                v-if="scanJob.total"
                :percentage="Math.round((scanJob.done / scanJob.total) * 100)"
              />
              <!-- 本轮处置结果汇总：一眼看出哪些是跳过（没发请求）、哪些真的抓了 -->
              <div v-if="scanOutcomes.length" class="outcomes">
                <span v-for="o in scanOutcomes" :key="o.key" class="outcome" :class="o.cls">
                  {{ o.key }} {{ o.value }}
                </span>
              </div>
              <!-- 每条线程的实时执行情况 -->
              <div v-if="scanJob.workers && scanJob.workers.length" class="workers">
                <div v-for="w in scanJob.workers" :key="w.id" class="worker-line">
                  <span class="w-id">线程{{ w.id + 1 }}</span>
                  <span class="w-rj" :class="{ idle: !w.rj }">{{ w.rj || '空闲' }}</span>
                  <span class="w-stage" :class="stageClass(w.result || w.stage)">{{
                    w.result || w.stage
                  }}</span>
                </div>
              </div>
              <div v-if="scanJob.status === 'done' && scanJob.removed > 0" class="removed-note">
                已移除 {{ scanJob.removed }} 个源文件夹已不存在的工作
              </div>
              <div v-if="scanJob.errors.length" class="errors">
                <div v-for="(e, i) in scanJob.errors.slice(0, 20)" :key="i" class="err">⚠ {{ e }}</div>
              </div>
            </div>
          </div>
        </section>

        <!-- 2. 抓取与封面 -->
        <section
          id="sec-fetch"
          v-show="!isMobile || activeSection === 'fetch'"
          class="settings-section"
        >
          <div class="card" v-contrast.surface>
            <div class="card-head">
              <div class="card-title">抓取与封面</div>
              <div class="card-desc">网络代理、DLsite 页面模板、封面缓存目录与默认封面。</div>
            </div>

            <div class="field">
              <div class="field-label">代理服务器（用于 DLsite 抓取）</div>
              <el-input
                v-model="proxy"
                placeholder="http://host:port 或 socks5://host:port（留空则不使用代理）"
              />
              <div class="hint">仅作用于 DLsite 元数据抓取请求，不影响本地文件访问。</div>
            </div>

            <details class="adv">
              <summary>高级：DLsite URL 模板</summary>
              <div class="hint">一般无需修改，除非页面结构变化需要调整 URL 模板。</div>
              <el-input
                v-model="dlsite_base"
                placeholder="https://www.dlsite.com"
                style="margin-bottom: 8px"
              />
              <el-input v-model="dlsite_path" placeholder="/maniax/work/=/product_id/{rj}.html" />
            </details>

            <div class="field">
              <div class="field-label">封面存储目录</div>
              <el-input v-model="coverDir" placeholder="留空则使用默认目录（backend/data/covers）" />
              <div class="hint">
                下载的封面缓存存放路径，可填绝对路径。修改后新抓取的封面会保存到新位置，已存在的封面仍在原处。
              </div>
            </div>

            <div class="field">
              <div class="field-label">默认封面（无封面作品兜底）</div>
              <div class="hint">上传一张图片（jpg / png，≤50MB）。没有封面的作品会用此图作为封面。</div>
              <div v-if="hasDefaultCover" class="def-cover">
                <img :src="defaultCoverUrl()" alt="默认封面" />
              </div>
              <div class="def-cover-actions">
                <el-button type="primary" @click="pickCoverFile">上传默认封面</el-button>
                <el-button v-if="hasDefaultCover" type="danger" plain @click="doRemoveDefaultCover"
                  >删除默认封面</el-button
                >
              </div>
              <input
                ref="coverFileInput"
                type="file"
                accept="image/jpeg,image/png"
                style="display: none"
                @change="onCoverFileChange"
              />
            </div>

            <div class="actions">
              <el-button :loading="coverRunning" @click="doCoverRedownload"
                >重新下载缺失封面</el-button
              >
              <el-checkbox v-model="refreshStats" :disabled="coverRunning" class="stats-check">
                更新评论、评分、销量数据
              </el-checkbox>
            </div>

            <div v-if="coverJob && coverJob.status !== 'idle'" class="job-block">
              <div class="job-title">封面重下进度</div>
              <div class="status-line">
                <el-tag
                  :type="
                    coverJob.status === 'error'
                      ? 'danger'
                      : coverJob.status === 'done'
                        ? 'success'
                        : 'primary'
                  "
                >
                  {{ coverJob.status }}
                </el-tag>
                <span v-if="coverJob.status === 'running'" class="current">
                  {{ coverJob.done }}/{{ coverJob.total }} — {{ coverJob.current }}
                </span>
              </div>
              <el-progress
                v-if="coverJob.total"
                :percentage="Math.round((coverJob.done / coverJob.total) * 100)"
              />
              <div v-if="coverJob.status === 'done'" class="removed-note">
                已下载 {{ coverJob.downloaded }} 个，跳过 {{ coverJob.skipped }} 个<template
                  v-if="coverJob.statsUpdated"
                >
                  ，更新价格 / 评分 / 评论数 / 销量 {{ coverJob.statsUpdated }} 个</template
                >
              </div>
              <div v-if="coverJob.errors.length" class="errors">
                <div v-for="(e, i) in coverJob.errors.slice(0, 20)" :key="i" class="err">
                  ⚠ {{ e }}
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- 3. 浏览与播放 -->
        <section
          id="sec-browse"
          v-show="!isMobile || activeSection === 'browse'"
          class="settings-section"
        >
          <div class="card" v-contrast.surface>
            <div class="card-head">
              <div class="card-title">浏览与播放</div>
              <div class="card-desc">分页数量、快进步长与作品卡片密度。</div>
            </div>

            <div class="setting-row">
              <div class="setting-label">
                <div>每页加载数量</div>
                <div class="hint">媒体库一次加载的作品数量，默认 20；向下滚动自动加载同样数量。</div>
              </div>
              <el-input-number v-model="pageSize" :min="1" :max="200" />
            </div>

            <div class="setting-row">
              <div class="setting-label">
                <div>播放快进 / 快退秒数</div>
                <div class="hint">底部播放条「快进 / 快退」按钮一次跳转的秒数，默认 15 秒。</div>
              </div>
              <el-input-number v-model="seekSeconds" :min="1" :max="300" />
            </div>

            <div class="setting-row">
              <div class="setting-label">
                <div>作品卡片大小</div>
                <div class="hint">影响媒体库、收藏与推荐卡片的宽度。</div>
              </div>
              <div class="card-size-ctrl">
                <el-radio-group v-model="cardSize" size="small">
                  <el-radio-button value="small">小</el-radio-button>
                  <el-radio-button value="medium">中</el-radio-button>
                  <el-radio-button value="large">大</el-radio-button>
                  <el-radio-button value="custom">自定义</el-radio-button>
                </el-radio-group>
                <el-input-number
                  v-if="cardSize === 'custom'"
                  v-model="cardWidth"
                  :min="80"
                  :max="480"
                  size="small"
                  controls-position="right"
                />
              </div>
            </div>

            <div class="setting-row">
              <div class="setting-label">
                <div>移动端锁定两列</div>
                <div class="hint">
                  勾选后移动端（宽度 ≤ 760px）无视上面选的小 / 中 / 大 / 自定义宽度， 一律每行两列展示；不勾选则按卡片尺寸实际展示。
                </div>
              </div>
              <el-checkbox v-model="cardMobileTwoCol">移动端锁定为每行两列</el-checkbox>
            </div>
          </div>
        </section>

        <!-- 4. 外观 · 配色 -->
        <section
          id="sec-theme"
          v-show="!isMobile || activeSection === 'theme'"
          class="settings-section span-2"
        >
          <div class="card" v-contrast.surface>
            <div class="card-head">
              <div class="card-title">外观 · 配色</div>
              <div class="card-desc">
                主题色作用于导航栏、hover 框线、播放条、卡片下半部分与设置界面等全局底色；声优 /
                类型标签是独立配色。每项可选预设色、用拾色器选色，或直接输入 16 进制色值（留空使用默认）。
              </div>
            </div>

            <div v-for="item in COLOR_ITEMS" :key="item.key" class="setting-row">
              <div class="setting-label">
                <div>{{ item.label }}</div>
                <div class="hint">{{ item.hint }}</div>
              </div>
              <div class="color-ctrl">
                <span
                  v-for="c in PRESET_COLORS"
                  :key="c"
                  class="swatch"
                  :class="{ active: (themeColors[item.key] || '').toLowerCase() === c.toLowerCase() }"
                  :style="{ background: c }"
                  :title="c"
                  @click="themeColors[item.key] = c"
                />
                <el-color-picker v-model="themeColors[item.key]" size="small" />
                <el-input
                  v-model="themeColors[item.key]"
                  size="small"
                  class="hex-input"
                  placeholder="#RRGGBB"
                />
              </div>
            </div>

            <div class="color-reset">
              <el-button size="small" @click="resetThemeColors">恢复默认配色</el-button>
            </div>
          </div>
        </section>

        <!-- 5. 外观 · 材质与动效 -->
        <section
          id="sec-material"
          v-show="!isMobile || activeSection === 'material'"
          class="settings-section span-2"
        >
          <div class="card" v-contrast.surface>
            <div class="card-head">
              <div class="card-title">外观 · 材质与动效</div>
              <div class="card-desc">
                壁纸与全局模糊 / 透明度 / 动画时长。壁纸与模糊为全局设置（所有用户 / 设备一致）；桌面端与移动端各用一张壁纸，按窗口宽度自动切换。
              </div>
            </div>

            <div class="material-grid">
              <div v-for="wp in WALLPAPERS" :key="wp.kind" class="wallpaper-row">
                <div class="wallpaper-label">{{ wp.label }}</div>
                <div
                  class="wallpaper-preview"
                  :class="{ off: hasWallpaperOf(wp.kind) && !wallpaperEnabled[wp.kind] }"
                >
                  <img
                    v-if="hasWallpaperOf(wp.kind)"
                    :src="wallpaperPreview(wp.kind)"
                    :alt="wp.label"
                  />
                  <span v-else class="wallpaper-empty">未设置</span>
                </div>
                <div class="wallpaper-actions">
                  <el-button
                    v-if="hasWallpaperOf(wp.kind)"
                    size="small"
                    :type="wallpaperEnabled[wp.kind] ? 'primary' : 'default'"
                    plain
                    :title="wallpaperEnabled[wp.kind] ? '点击停用' : '点击启用'"
                    @click="toggleWallpaper(wp.kind)"
                    >{{ wallpaperEnabled[wp.kind] ? '启用中' : '停用中' }}</el-button
                  >
                  <el-button size="small" type="primary" @click="pickWallpaper(wp.kind)"
                    >上传</el-button
                  >
                  <el-button
                    v-if="hasWallpaperOf(wp.kind)"
                    size="small"
                    type="danger"
                    plain
                    @click="doRemoveWallpaper(wp.kind)"
                    >删除</el-button
                  >
                </div>
              </div>
              <input
                ref="wallpaperFileInput"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                style="display: none"
                @change="onWallpaperFileChange"
              />

              <div class="setting-row">
                <div class="setting-label">
                  <div>壁纸模糊</div>
                  <div class="hint">壁纸本身的模糊程度，越大越柔和。拖动后立即生效。</div>
                </div>
                <el-slider
                  v-model="wallpaperBlur"
                  :min="0"
                  :max="100"
                  class="blur-slider"
                  @change="onSliderCommit"
                />
              </div>
              <div class="setting-row">
                <div class="setting-label">
                  <div>面板模糊</div>
                  <div class="hint">
                    作品卡片、导航栏、侧栏、播放栏、设置卡片等大色块面板的亚克力毛玻璃强度。 0
                    表示关闭；无壁纸时面板后方的内容同样会被模糊。
                  </div>
                </div>
                <el-slider
                  v-model="panelBlur"
                  :min="0"
                  :max="100"
                  class="blur-slider"
                  @change="onSliderCommit"
                />
              </div>
              <div class="setting-row">
                <div class="setting-label">
                  <div>面板透明度</div>
                  <div class="hint">
                    设置卡片 / 顶部栏 / 详情页信息区 / 播放器面板底色的不透明度，0 全透、100 完全不透明。
                  </div>
                </div>
                <el-slider
                  v-model="panelOpacity"
                  :min="0"
                  :max="100"
                  class="blur-slider"
                  @change="onSliderCommit"
                />
              </div>
              <div class="setting-row">
                <div class="setting-label">
                  <div>标签模糊</div>
                  <div class="hint">声优 / 类型标签的亚克力毛玻璃强度，与面板分开调节。</div>
                </div>
                <el-slider
                  v-model="tagBlur"
                  :min="0"
                  :max="100"
                  class="blur-slider"
                  @change="onSliderCommit"
                />
              </div>
              <div class="setting-row">
                <div class="setting-label">
                  <div>声优标签透明度</div>
                  <div class="hint">声优标签底色的不透明度，越高越不透明（1-100%）。</div>
                </div>
                <el-slider
                  v-model="actorTagOpacity"
                  :min="1"
                  :max="100"
                  class="blur-slider"
                  @change="onSliderCommit"
                />
              </div>
              <div class="setting-row">
                <div class="setting-label">
                  <div>类型标签透明度</div>
                  <div class="hint">作品类型标签（含卡片封面上的标签）底色的不透明度（1-100%）。</div>
                </div>
                <el-slider
                  v-model="genreTagOpacity"
                  :min="1"
                  :max="100"
                  class="blur-slider"
                  @change="onSliderCommit"
                />
              </div>
              <div class="setting-row">
                <div class="setting-label">
                  <div>文件列表透明度</div>
                  <div class="hint">作品详情页文件列表底色的不透明度。</div>
                </div>
                <el-slider
                  v-model="filelistOpacity"
                  :min="0"
                  :max="100"
                  class="blur-slider"
                  @change="onSliderCommit"
                />
              </div>
              <div class="setting-row">
                <div class="setting-label">
                  <div>控件透明度</div>
                  <div class="hint">输入框、按钮、标签底色等控件的不透明度，0 全透、100 完全不透明。</div>
                </div>
                <el-slider
                  v-model="controlOpacity"
                  :min="0"
                  :max="100"
                  class="blur-slider"
                  @change="onSliderCommit"
                />
              </div>
              <div class="setting-row">
                <div class="setting-label">
                  <div>动画时长</div>
                  <div class="hint">
                    全站动画 / 过渡的时长（0-1 秒），如文件列表展开收起、图片模式收放、
                    hover 反馈等。0 秒表示关闭动画。
                  </div>
                </div>
                <div class="anim-ctrl">
                  <el-slider
                    v-model="animationDuration"
                    :min="0"
                    :max="1"
                    :step="0.05"
                    class="blur-slider"
                    @change="onSliderCommit"
                  />
                  <span class="anim-value">{{ animationDuration.toFixed(2) }}s</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- 6. 相关推荐 -->
        <section
          id="sec-recommend"
          v-show="!isMobile || activeSection === 'recommend'"
          class="settings-section"
        >
          <div class="card" v-contrast.surface>
            <div class="card-head">
              <div class="card-title">相关推荐</div>
              <div class="card-desc">作品详情页的相关作品推荐，可手动触发重新计算。</div>
            </div>

            <div class="setting-row">
              <div class="setting-label">
                <div>开启相关推荐</div>
                <div class="hint">在作品详情页的文件列表下方展示相关作品推荐。</div>
              </div>
              <el-switch v-model="recEnabled" />
            </div>
            <div class="setting-row">
              <div class="setting-label">
                <div>扫描完成后自动计算</div>
                <div class="hint">每次作品库扫描完成后自动更新推荐关系。</div>
              </div>
              <el-switch v-model="recAutoCalc" />
            </div>
            <div class="setting-row">
              <div class="setting-label">
                <div>立即计算</div>
                <div class="hint">手动重新计算所有作品的推荐关系，无需等待扫描。</div>
              </div>
              <el-button :loading="recCalcRunning" @click="doRecommendationCalc"
                >立即计算推荐</el-button
              >
            </div>
            <div v-if="recJob && recJob.status !== 'idle'" class="rec-status">
              <div class="status-line">
                <el-tag
                  :type="
                    recJob.status === 'error'
                      ? 'danger'
                      : recJob.status === 'done'
                        ? 'success'
                        : 'primary'
                  "
                >
                  {{ recJob.status }}
                </el-tag>
                <span v-if="recJob.status === 'running'" class="current"
                  >正在计算 {{ recJob.done }}/{{ recJob.total }}</span
                >
                <span v-else-if="recJob.status === 'done' && recJob.skipped" class="current">
                  作品数据未变化，已跳过计算（{{ recJob.total }} 部）
                </span>
                <span v-else-if="recJob.status === 'done'" class="current">
                  已为 {{ recJob.total }} 个作品生成 {{ recJob.rows }} 条推荐
                </span>
              </div>
              <div v-if="recJob.errors.length" class="errors">
                <div v-for="(e, i) in recJob.errors.slice(0, 10)" :key="i" class="err">⚠ {{ e }}</div>
              </div>
            </div>
          </div>
        </section>

        <!-- 7. 维护 -->
        <section
          id="sec-maintain"
          v-show="!isMobile || activeSection === 'maintain'"
          class="settings-section"
        >
          <div class="card danger-card" v-contrast.surface>
            <div class="card-head">
              <div class="card-title">维护</div>
              <div class="card-desc">
                清空媒体库会删除所有作品元数据与封面缓存文件；播放历史与播放计数保留，重新扫描后自动接回。
              </div>
            </div>
            <div class="actions">
              <el-button type="danger" plain :loading="resetting" @click="doReset"
                >清空媒体库</el-button
              >
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useSettingsStore } from '../stores/settings'
import { useLibraryStore } from '../stores/library'
import { useAppearance } from '../composables/useAppearance'
import { useIsMobile } from '../composables/useIsMobile'
import {
  startScan,
  scanEventsUrl,
  pauseScan,
  resumeScan,
  startCoverRedownload,
  resetLibrary,
  uploadDefaultCover,
  removeDefaultCover,
  defaultCoverUrl,
  startRecommendationCalc,
  uploadWallpaper,
  removeWallpaper,
  wallpaperUrl,
} from '../api'
import type { ScanJob, CoverJob, RecommendationJob, CardSize, WallpaperKind, AppSettings } from '../api/types'

const store = useSettingsStore()
const library = useLibraryStore()

/** 设置分区：顺序即导航与内容的排列顺序；移动端按此顺序横向切换 */
const SETTINGS_SECTIONS = [
  { id: 'media', label: '媒体库与扫描' },
  { id: 'fetch', label: '抓取与封面' },
  { id: 'browse', label: '浏览与播放' },
  { id: 'theme', label: '外观 · 配色' },
  { id: 'material', label: '外观 · 材质与动效' },
  { id: 'recommend', label: '相关推荐' },
  { id: 'maintain', label: '维护' },
] as const
type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id']

const isMobile = useIsMobile()
const activeSection = ref<SettingsSectionId>('media')

/** 桌面：滚动到分区锚点；移动端：切换分区（只显示当前分区） */
let sectionLockUntil = 0
function goSection(id: SettingsSectionId) {
  activeSection.value = id
  if (isMobile.value) {
    window.scrollTo({ top: 0, behavior: 'auto' })
    return
  }
  // 平滑滚动期间锁定高亮，避免导航在动画途中反复跳动
  sectionLockUntil = Date.now() + 700
  document.getElementById(`sec-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/**
 * 桌面档滚动时高亮当前分区（移动端单分区显示，无需跟随）。
 * rAF 节流，避免滚动期间反复读取布局。
 */
let sectionScrollTick = false
function onSettingsScroll() {
  if (sectionScrollTick || isMobile.value) return
  if (Date.now() < sectionLockUntil) return
  sectionScrollTick = true
  requestAnimationFrame(() => {
    sectionScrollTick = false
    const line = 96
    let current: SettingsSectionId = SETTINGS_SECTIONS[0].id
    for (const s of SETTINGS_SECTIONS) {
      const el = document.getElementById(`sec-${s.id}`)
      if (el && el.getBoundingClientRect().top <= line) current = s.id
    }
    if (activeSection.value !== current) activeSection.value = current
  })
}

const paths = ref<string[]>([])
const scanDepth = ref(2)
const scanConcurrency = ref(5)
const pageSize = ref(20)
const seekSeconds = ref(15)
const proxy = ref('')
const dlsite_base = ref('https://www.dlsite.com')
const dlsite_path = ref('/maniax/work/=/product_id/{rj}.html')
const coverDir = ref('')
const hasDefaultCover = ref(false)
const coverFileInput = ref<HTMLInputElement | null>(null)

const saving = ref(false)
let wallpaperSaveTimer: number | undefined
/** 改动后焦点已不在设置区内（色板等不抢焦点的控件）时的补存定时器 */
let focusEscapeTimer: number | undefined
/** 是否有「非壁纸」设置未保存（壁纸相关改动立即生效，不等保存） */
const dirtyNonWallpaper = ref(false)
/** 表单改动序号：保存期间又发生改动时序号会变，保存结束后据此补存一次 */
let changeSeq = 0
/** 上一次保存成功的时间戳：壁纸静默保存据此避免重复请求 */
let lastSaveAt = 0
/** 初始化 / 回填表单时，避免被 watch 当成用户修改 */
let suppressAutoSave = true
const scanning = ref(false)
const scanJob = ref<ScanJob | null>(null)
const coverRunning = ref(false)
const coverJob = ref<CoverJob | null>(null)
/** 勾选后「重新下载缺失封面」会对所有作品更新价格 / 评分 / 评论数 / 销量 */
const refreshStats = ref(false)
const resetting = ref(false)

const recEnabled = ref(true)
const recAutoCalc = ref(true)
const recJob = ref<RecommendationJob | null>(null)
const recCalcRunning = ref(false)

/**
 * 任务状态走 SSE 推送（一条连接同时推扫描 / 封面 / 推荐三类任务）。
 * 页面刷新或断线重连时后端会先推一帧全量快照，状态自然恢复，无需轮询兜底。
 */
let eventSource: EventSource | null = null

// ---- 外观 / 壁纸 / 主题配色 ----
const {
  hasWallpaperDesktop,
  hasWallpaperMobile,
  apply: applyAppearance,
  refreshWallpapers,
  bumpWallpaperVersion,
  previewWallpaperEnabled,
  clearWallpaperEnabledPreview,
  previewWallpaperBlur,
  clearWallpaperBlurPreview,
} = useAppearance()
const wallpaperBlur = ref(20)
/** 面板亚克力模糊（0-100） */
const panelBlur = ref(40)
/** 标签亚克力模糊（0-100） */
const tagBlur = ref(30)
const panelOpacity = ref(62)
const filelistOpacity = ref(62)
const controlOpacity = ref(70)
const cardSize = ref<CardSize>('medium')
const cardWidth = ref(180)
/** 移动端锁定每行两列（勾选后无视卡片尺寸） */
const cardMobileTwoCol = ref(false)
/** 声优标签不透明度（1-100） */
const actorTagOpacity = ref(62)
/** 类型标签不透明度（1-100） */
const genreTagOpacity = ref(62)
/** 全局动画时长（秒，0-1）；0 表示关闭动画 */
const animationDuration = ref(0.25)
/** el-color-picker 点「清空」会给到 null，所以这里允许 null，保存时再收敛为 ''。 */
const themeColors = reactive<Record<'theme_color_nav' | 'theme_color_actor' | 'theme_color_tag', string | null>>({
  theme_color_nav: '',
  theme_color_actor: '#7BC86C',
  theme_color_tag: '#F2A65A',
})
/** 本地版本号：仅在上传 / 删除后自增，用于让预览图破缓存（进页面时不换，避免闪一下） */
const wallpaperVersion = ref(0)
const wallpaperFileInput = ref<HTMLInputElement | null>(null)
const pendingWallpaperKind = ref<WallpaperKind>('desktop')

const WALLPAPERS: Array<{ kind: WallpaperKind; label: string }> = [
  { kind: 'desktop', label: '桌面端壁纸' },
  { kind: 'mobile', label: '移动端壁纸' },
]
/** 桌面端 / 移动端壁纸是否启用（文件保留，停用后不应用） */
const wallpaperEnabled = reactive<Record<WallpaperKind, boolean>>({
  desktop: true,
  mobile: true,
})
/** 预设配色（偏二次元的高饱和色） */
const PRESET_COLORS = ['#4FA8F5', '#A78BFA', '#7BC86C', '#F78FB3', '#F2A65A']
const COLOR_ITEMS: Array<{ key: keyof typeof themeColors; label: string; hint: string }> = [
  {
    key: 'theme_color_nav',
    label: '主题色',
    hint: '顶部导航栏、hover 框线、播放条、卡片下半部分、设置界面等全局底色都由它决定。',
  },
  { key: 'theme_color_actor', label: '声优标签颜色', hint: '作品卡片与详情页的声优标签底色。' },
  { key: 'theme_color_tag', label: '类型标签颜色', hint: '卡片封面标签与详情页类型标签底色。' },
]

/** 当前表单 -> 保存请求体。 */
function currentPayload(): Partial<AppSettings> {
  return {
    source_paths: paths.value.map((p) => p.trim()).filter(Boolean),
    scan_depth: scanDepth.value,
    scan_concurrency: scanConcurrency.value,
    page_size: pageSize.value,
    seek_seconds: seekSeconds.value,
    proxy: proxy.value.trim(),
    dlsite_base: dlsite_base.value.trim(),
    dlsite_path: dlsite_path.value.trim(),
    cover_dir: coverDir.value.trim(),
    recommendation_enabled: recEnabled.value,
    recommendation_auto_calc: recAutoCalc.value,
    wallpaper_desktop_enabled: wallpaperEnabled.desktop,
    wallpaper_mobile_enabled: wallpaperEnabled.mobile,
    wallpaper_blur: wallpaperBlur.value,
    panel_blur: panelBlur.value,
    tag_blur: tagBlur.value,
    panel_opacity: panelOpacity.value,
    filelist_opacity: filelistOpacity.value,
    control_opacity: controlOpacity.value,
    card_size: cardSize.value,
    card_width: cardWidth.value,
    card_mobile_two_col: cardMobileTwoCol.value,
    theme_color_nav: (themeColors.theme_color_nav || '').trim(),
    theme_color_actor: (themeColors.theme_color_actor || '').trim(),
    theme_color_tag: (themeColors.theme_color_tag || '').trim(),
    actor_tag_opacity: actorTagOpacity.value,
    genre_tag_opacity: genreTagOpacity.value,
    animation_duration: animationDuration.value,
  }
}

/** 把服务端设置填回表单（初始化与取消修改共用）。 */
function applySettingsToForm(s: AppSettings | null) {
  if (!s) return
  paths.value = s.source_paths.length ? [...s.source_paths] : ['']
  scanDepth.value = s.scan_depth
  scanConcurrency.value = s.scan_concurrency
  pageSize.value = s.page_size
  seekSeconds.value = s.seek_seconds
  proxy.value = s.proxy
  dlsite_base.value = s.dlsite_base
  dlsite_path.value = s.dlsite_path
  coverDir.value = s.cover_dir
  recEnabled.value = s.recommendation_enabled
  recAutoCalc.value = s.recommendation_auto_calc
  wallpaperEnabled.desktop = s.wallpaper_desktop_enabled !== false
  wallpaperEnabled.mobile = s.wallpaper_mobile_enabled !== false
  wallpaperBlur.value = s.wallpaper_blur
  panelBlur.value = s.panel_blur
  tagBlur.value = s.tag_blur
  panelOpacity.value = s.panel_opacity
  filelistOpacity.value = s.filelist_opacity
  controlOpacity.value = s.control_opacity
  cardSize.value = s.card_size
  cardWidth.value = s.card_width
  cardMobileTwoCol.value = s.card_mobile_two_col === true
  themeColors.theme_color_nav = s.theme_color_nav
  themeColors.theme_color_actor = s.theme_color_actor
  themeColors.theme_color_tag = s.theme_color_tag
  actorTagOpacity.value = s.actor_tag_opacity
  genreTagOpacity.value = s.genre_tag_opacity
  animationDuration.value = s.animation_duration
}

/** 触发「弹出保存提示」的表单状态：壁纸相关（模糊 / 启停）不在其中，它们立即生效。 */
const formState = computed(() => [
  [...paths.value],
  scanDepth.value,
  scanConcurrency.value,
  pageSize.value,
  seekSeconds.value,
  proxy.value,
  dlsite_base.value,
  dlsite_path.value,
  coverDir.value,
  recEnabled.value,
  recAutoCalc.value,
  panelBlur.value,
  tagBlur.value,
  panelOpacity.value,
  filelistOpacity.value,
  controlOpacity.value,
  cardSize.value,
  cardWidth.value,
  cardMobileTwoCol.value,
  themeColors.theme_color_nav,
  themeColors.theme_color_actor,
  themeColors.theme_color_tag,
  actorTagOpacity.value,
  genreTagOpacity.value,
  animationDuration.value,
])

function clearAutoSaveTimers() {
  if (wallpaperSaveTimer !== undefined) {
    clearTimeout(wallpaperSaveTimer)
    wallpaperSaveTimer = undefined
  }
  if (focusEscapeTimer !== undefined) {
    clearTimeout(focusEscapeTimer)
    focusEscapeTimer = undefined
  }
}

/** 有未保存修改时立即静默保存（失焦 / 鼠标离开控件即生效，成功提示 1 秒）。 */
function flushAutoSave() {
  if (suppressAutoSave || !dirtyNonWallpaper.value || saving.value) return
  void save(false, true)
}

/**
 * 滑杆松开左键（el-slider 的 change）即生效，不必再点别处等失焦。
 * 顺带取消壁纸模糊排队中的 600ms 静默保存，避免重复请求。
 */
function onSliderCommit() {
  if (suppressAutoSave || saving.value) return
  clearAutoSaveTimers()
  void save(false, true)
}

/**
 * 控件失去焦点即生效。
 * 焦点在同一控件组（.setting-row / .field）内部或 Element Plus 弹层里移动不算离开，
 * 例如颜色值输入框 ↔ 取色器、多个源路径输入框之间切换。
 */
function onSettingsFocusOut(e: FocusEvent) {
  if (suppressAutoSave || !dirtyNonWallpaper.value) return
  const group = (e.target as HTMLElement | null)?.closest?.('.setting-row, .field')
  const next = e.relatedTarget as HTMLElement | null
  if (next && (group?.contains(next) || next.closest?.('.el-popper'))) return
  // 等焦点落定再存：避免点「保存设置」时先自动存一次、紧接着手动再存一次
  window.setTimeout(flushAutoSave, 0)
}

/**
 * 鼠标离开控件行同样立即保存。
 * 覆盖滑杆拖完 / 开关点完这类焦点仍留在控件上的场景；
 * mouseleave 不冒泡，但捕获阶段能收到，这里只处理「离开整行」。
 */
function onSettingsMouseLeave(e: MouseEvent) {
  if (!dirtyNonWallpaper.value) return
  const row = (e.target as HTMLElement | null)?.closest?.('.setting-row')
  if (!row) return
  const next = e.relatedTarget as Node | null
  if (next && row.contains(next)) return
  flushAutoSave()
}

watch(formState, () => {
  if (suppressAutoSave) return
  changeSeq += 1
  dirtyNonWallpaper.value = true
  // 色板 / 按钮式选项这类不抢焦点的控件不会触发失焦事件：
  // 改动后焦点不在设置区内，说明这次点击已经结束，直接保存。
  if (focusEscapeTimer !== undefined) clearTimeout(focusEscapeTimer)
  focusEscapeTimer = window.setTimeout(() => {
    focusEscapeTimer = undefined
    if (dirtyNonWallpaper.value && !saving.value) {
      const active = document.activeElement as HTMLElement | null
      if (!active || !active.closest?.('.settings')) flushAutoSave()
    }
  }, 200)
})

/** 壁纸相关设置：立即预览；没有其他未保存修改时静默保存。 */
function scheduleSilentWallpaperSave() {
  if (dirtyNonWallpaper.value) return
  if (wallpaperSaveTimer !== undefined) clearTimeout(wallpaperSaveTimer)
  wallpaperSaveTimer = window.setTimeout(() => {
    wallpaperSaveTimer = undefined
    if (dirtyNonWallpaper.value || saving.value) return
    // 刚保存过（如滑杆松开已存过一次）就不再重复请求
    if (Date.now() - lastSaveAt < 700) return
    void save(false, true)
  }, 600)
}

watch(
  [wallpaperBlur, () => wallpaperEnabled.desktop, () => wallpaperEnabled.mobile],
  () => {
    if (suppressAutoSave) return
    // 壁纸模糊拖动即时生效；启停已由 toggleWallpaper 即时预览
    previewWallpaperBlur(wallpaperBlur.value)
    scheduleSilentWallpaperSave()
  }
)

function toggleWallpaper(kind: WallpaperKind) {
  wallpaperEnabled[kind] = !wallpaperEnabled[kind]
  // 壁纸启停立即预览，不必等自动保存
  previewWallpaperEnabled(kind, wallpaperEnabled[kind])
}

onMounted(async () => {
  const s = await store.load()
  applySettingsToForm(s)
  hasDefaultCover.value = s.has_default_cover === true
  // 先建 SSE 连接：连上后端会立刻推一帧全量快照（扫描 / 封面 / 推荐），
  // 所以刷新页面、断线重连都不需要再单独拉一次状态。
  connectEvents()
  await refreshWallpapers() // 只探测，不换版本号，避免进入本页时壁纸重载闪屏
  await nextTick()
  suppressAutoSave = false
  window.addEventListener('scroll', onSettingsScroll, { passive: true })
})

onUnmounted(() => {
  window.removeEventListener('scroll', onSettingsScroll)
  clearAutoSaveTimers()
  clearWallpaperBlurPreview()
  clearWallpaperEnabledPreview()
  disconnectEvents()
})

async function save(showMessage = true, appliedTip = false) {
  clearAutoSaveTimers()
  saving.value = true
  const seq = changeSeq
  try {
    await store.save(currentPayload())
    lastSaveAt = Date.now()
    // 保存期间又改过 → 仍算未保存，等这次请求结束后自动补存
    dirtyNonWallpaper.value = changeSeq !== seq
    clearWallpaperBlurPreview()
    applyAppearance() // 立即生效，无需刷新页面
    if (showMessage) ElMessage.success('已保存')
    else if (appliedTip) ElMessage({ message: '设置已生效', type: 'success', duration: 1000 })
  } catch (e) {
    ElMessage.error('保存失败: ' + (e as Error).message)
  } finally {
    saving.value = false
    if (changeSeq !== seq) flushAutoSave()
  }
}

async function doScan() {
  await save()
  scanning.value = true
  try {
    // 启动成功后由 SSE 推首个 running 快照，这里不用再拉状态
    await startScan()
  } catch (e) {
    ElMessage.error('启动扫描失败: ' + (e as Error).message)
  } finally {
    scanning.value = false
  }
}

async function doPause() {
  try {
    await pauseScan()
  } catch {
    ElMessage.error('暂停失败')
  }
}

async function doResume() {
  try {
    await resumeScan()
  } catch {
    ElMessage.error('继续失败')
  }
}

function pickCoverFile() {
  coverFileInput.value?.click()
}

/** 图片上传上限，与后端（50MB）保持一致：前端先拦一次，免得白传一趟才吃 413。 */
const MAX_IMAGE_BYTES = 50 * 1024 * 1024

/** 上传前校验体积，超限给出明确提示。 */
function checkImageSize(file: File): boolean {
  if (file.size <= MAX_IMAGE_BYTES) return true
  ElMessage.error(`图片 ${(file.size / 1024 / 1024).toFixed(1)}MB，超过 50MB 上限`)
  return false
}

/**
 * 提取接口错误信息。axios 默认只给「Request failed with status code 413」这种无用文案，
 * 能拿到后端返回的 error 字段时优先用它。
 */
function apiErrorMessage(e: unknown, fallback: string): string {
  const data = (e as { response?: { data?: { error?: string } } })?.response?.data
  return data?.error || (e as Error)?.message || fallback
}

async function onCoverFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // 允许重复选择同一文件
  if (!file || !checkImageSize(file)) return
  const ext = file.type === 'image/png' ? 'png' : 'jpg'
  const reader = new FileReader()
  reader.onload = async () => {
    const dataUrl = String(reader.result)
    const data = dataUrl.split(',')[1] || ''
    try {
      await uploadDefaultCover(data, ext)
      hasDefaultCover.value = true
      ElMessage.success('默认封面上传成功')
    } catch (err) {
      ElMessage.error('上传失败：' + apiErrorMessage(err, '图片可能超过 50MB'))
    }
  }
  reader.readAsDataURL(file)
}

async function doRemoveDefaultCover() {
  try {
    await removeDefaultCover()
    hasDefaultCover.value = false
    ElMessage.success('已删除默认封面')
  } catch {
    ElMessage.error('删除失败')
  }
}

/** 处置结果的固定展示顺序。 */
const OUTCOME_ORDER = ['已处理', '跳过', '禁售', '下架', '失败'] as const

/** 本轮扫描的处置结果汇总（已处理 / 跳过 / 禁售 / 下架 / 失败）。 */
const scanOutcomes = computed(() =>
  OUTCOME_ORDER.filter((k) => (scanJob.value?.outcomes?.[k] || 0) > 0).map((k) => ({
    key: k,
    value: scanJob.value?.outcomes?.[k] || 0,
    cls: stageClass(k),
  }))
)

function stageClass(stage: string): string {
  if (stage === '完成' || stage === '已处理') return 'ok'
  if (stage === '跳过') return 'skip'
  if (stage === '已暂停') return 'pause'
  if (stage === '失败') return 'bad'
  return ''
}

/**
 * 建立任务状态推送连接（SSE）。
 *
 * 一条连接同时收三类任务：scan / cover / recommendation。后端在每个事件里推对应任务的
 * 完整快照，所以前端只是覆盖 ref，不做增量合并。断线时 EventSource 会按后端给的 retry
 * （3 秒）自动重连，**重连后后端立刻重推一次全量快照** —— 刷新页面也是同样的路径，
 * 因此不需要轮询兜底。
 */
function connectEvents() {
  disconnectEvents()
  const es = new EventSource(scanEventsUrl())
  eventSource = es

  es.addEventListener('scan', (e) => {
    const prev = scanJob.value?.status
    scanJob.value = JSON.parse((e as MessageEvent).data)
    if (prev === 'running' && scanJob.value?.status === 'done') ElMessage.success('扫描完成')
    if (prev === 'running' && scanJob.value?.status === 'error') ElMessage.error('扫描失败，详见错误列表')
  })

  es.addEventListener('cover', (e) => {
    const prev = coverJob.value?.status
    coverJob.value = JSON.parse((e as MessageEvent).data)
    if (prev === 'running' && coverJob.value?.status === 'done') ElMessage.success('封面重下完成')
    if (prev === 'running' && coverJob.value?.status === 'error') ElMessage.error('封面重下失败')
  })

  es.addEventListener('recommendation', (e) => {
    const prev = recJob.value?.status
    recJob.value = JSON.parse((e as MessageEvent).data)
    if (prev === 'running' && recJob.value?.status === 'done') {
      ElMessage.success(recJob.value.skipped ? '作品数据未变化，已跳过推荐计算' : '推荐计算完成')
    }
    if (prev === 'running' && recJob.value?.status === 'error') ElMessage.error('推荐计算失败')
  })

  es.onerror = () => {
    // readyState 为 CONNECTING 时浏览器正在自动重连，不用打扰用户；
    // CLOSED 表示连接被彻底放弃（如 token 失效返回 401）。
    if (es.readyState === EventSource.CLOSED) {
      console.warn('[yuzuki] 任务状态推送已断开，请刷新页面重试')
    }
  }
}

function disconnectEvents() {
  eventSource?.close()
  eventSource = null
}

async function doReset() {
  try {
    await ElMessageBox.confirm(
      '将删除媒体库中所有作品元数据与封面缓存文件，播放历史与播放计数会保留（重新扫描后自动接回）。确定继续吗？',
      '清空媒体库',
      { type: 'warning', confirmButtonText: '清空', cancelButtonText: '取消' }
    )
  } catch {
    return // 用户取消
  }
  resetting.value = true
  try {
    const r = await resetLibrary()
    library.resetLibraryData()
    ElMessage.success(`已清空 ${r.worksDeleted} 个作品、${r.coversDeleted} 个封面，可重新扫描`)
  } catch (e) {
    ElMessage.error('清空失败: ' + (e as Error).message)
  } finally {
    resetting.value = false
  }
}

async function doCoverRedownload() {
  await save()
  coverRunning.value = true
  try {
    // 进度由 SSE 推送，不用再拉状态
    await startCoverRedownload(refreshStats.value)
  } catch (e) {
    ElMessage.error('启动封面重下失败: ' + (e as Error).message)
  } finally {
    coverRunning.value = false
  }
}

async function doRecommendationCalc() {
  await save()
  recCalcRunning.value = true
  try {
    await startRecommendationCalc()
  } catch (e) {
    ElMessage.error('启动推荐计算失败: ' + (e as Error).message)
  } finally {
    recCalcRunning.value = false
  }
}

// ---- 壁纸 ----

/** 壁纸预览 URL（带破缓存时间戳）。 */
function wallpaperPreview(kind: WallpaperKind): string {
  return wallpaperUrl(kind, wallpaperVersion.value || undefined)
}

/** 指定端是否已上传壁纸。 */
function hasWallpaperOf(kind: WallpaperKind): boolean {
  return kind === 'mobile' ? hasWallpaperMobile.value : hasWallpaperDesktop.value
}

/** 上传 / 删除后：换版本号破缓存并重新探测（进设置页时只探测，不换版本号，避免闪屏）。 */
async function refreshWallpaperState() {
  wallpaperVersion.value = Date.now()
  await bumpWallpaperVersion()
}

function pickWallpaper(kind: WallpaperKind) {
  pendingWallpaperKind.value = kind
  wallpaperFileInput.value?.click()
}

async function onWallpaperFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // 允许重复选择同一文件
  if (!file || !checkImageSize(file)) return
  const kind = pendingWallpaperKind.value
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'
  const reader = new FileReader()
  reader.onload = async () => {
    const data = String(reader.result).split(',')[1] || ''
    try {
      await uploadWallpaper(kind, data, ext)
      await refreshWallpaperState()
      ElMessage.success('壁纸已上传')
    } catch (err) {
      ElMessage.error('上传失败：' + apiErrorMessage(err, '图片可能超过 50MB'))
    }
  }
  reader.readAsDataURL(file)
}

async function doRemoveWallpaper(kind: WallpaperKind) {
  try {
    await removeWallpaper(kind)
    await refreshWallpaperState()
    ElMessage.success('已删除壁纸')
  } catch {
    ElMessage.error('删除壁纸失败')
  }
}

/** 恢复内置默认配色（主题色留空 = 默认蓝，声优绿 / 类型橙）。 */
function resetThemeColors() {
  themeColors.theme_color_nav = ''
  themeColors.theme_color_actor = '#7BC86C'
  themeColors.theme_color_tag = '#F2A65A'
}
</script>

<style scoped>
/* ---- 页面骨架：桌面为「左导航 + 两列卡片」，窄屏退化为单列 ---- */
.settings {
  max-width: 1200px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.settings-head h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}
/* 保存入口：页面顶部常驻，不必滚到页尾 */
.save-chip {
  border: 1px solid var(--border);
  background: var(--panel);
  color: var(--muted);
  font: inherit;
  font-size: 13px;
  padding: 6px 14px;
  border-radius: 999px;
  cursor: pointer;
  transition: color var(--anim-duration) ease, border-color var(--anim-duration) ease,
    background var(--anim-duration) ease;
}
.save-chip:hover {
  color: var(--text);
  border-color: var(--accent);
}
.save-chip:disabled {
  opacity: 0.6;
  cursor: default;
}
.settings-shell {
  display: grid;
  grid-template-columns: 156px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}
.settings-nav {
  position: sticky;
  top: 76px;
  z-index: 10;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 14px;
}
.nav-item {
  border: none;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 13px;
  text-align: left;
  padding: 8px 10px;
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
  transition: color var(--anim-duration) ease, background var(--anim-duration) ease;
}
.nav-item:hover {
  color: var(--text);
}
.nav-item.active {
  color: var(--accent);
  background: var(--accent-soft);
}
.settings-body {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: start;
  min-width: 0;
}
.settings-section {
  min-width: 0;
  scroll-margin-top: 96px;
}
.settings-section.span-2 {
  grid-column: 1 / -1;
}
.card {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.card-title {
  font-weight: 600;
  font-size: 15px;
  color: var(--accent);
}
.card-head {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.card-desc {
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.55;
}
/* 字段块：标签在上、输入控件通栏（源路径 / 代理 / 封面目录等长输入项） */
.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 0;
  border-top: 1px solid var(--border);
}
.field-label {
  font-size: 14px;
}
/* 低频项折叠，避免长 URL 模板占版面 */
.adv {
  padding: 10px 0;
  border-top: 1px solid var(--border);
}
.adv summary {
  font-size: 13px;
  color: var(--muted);
  cursor: pointer;
  list-style: none;
}
.adv summary::-webkit-details-marker {
  display: none;
}
.adv summary::before {
  content: '▸ ';
  color: var(--accent);
}
.adv[open] summary::before {
  content: '▾ ';
}
.adv[open] summary {
  margin-bottom: 8px;
  color: var(--text);
}
/* 任务进度块：内联在触发按钮下方，不再单独成卡 */
.job-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 4px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: rgba(0, 0, 0, 0.16);
}
.job-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--accent);
}
/* 材质卡内部两列：壁纸行与滑杆各占一格，窄屏回落单列 */
.material-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 32px;
}
.material-grid .setting-row {
  align-items: center;
  min-height: 52px;
}
.paths {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.path-row {
  display: flex;
  gap: 8px;
}
.def-cover {
  align-self: flex-start;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  width: 140px;
  height: 140px;
  background: #0d0f12;
}
.def-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.def-cover-actions {
  display: flex;
  gap: 10px;
}
.hint {
  font-size: 13px;
  color: var(--muted);
}
.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  /* 放不下时整行换行，控件不会被挤出卡片 */
  flex-wrap: wrap;
  padding: 8px 0;
  border-bottom: 1px solid var(--border);
}
.setting-row:last-child {
  border-bottom: none;
}
.setting-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 14px;
  /* 允许收缩到比内容更窄，说明文字才会换行，而不是把右侧控件顶出卡片 */
  flex: 1 1 220px;
  min-width: 0;
}
.rec-status {
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-top: 1px solid var(--border);
  padding-top: 10px;
}
.actions {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  align-items: center;
}
.stats-check {
  font-size: 13px;
  color: var(--muted);
}
.danger-card {
  border-color: rgba(238, 136, 136, 0.4);
}
.status-line {
  display: flex;
  align-items: center;
  gap: 12px;
}
.current {
  font-size: 13px;
  color: var(--muted);
}
.removed-note {
  font-size: 13px;
  color: #e8c27a;
}
.workers {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
  background: #15181d;
}
.worker-line {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.w-id {
  color: var(--accent);
  flex-shrink: 0;
  width: 44px;
}
.w-rj {
  font-family: Consolas, monospace;
  flex-shrink: 0;
  width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.w-rj.idle {
  color: var(--muted);
}
.w-stage {
  color: #c3cbd7;
  flex: 1;
}
.w-stage.ok {
  color: #7bd88f;
}
.w-stage.pause {
  color: #e8c27a;
}
/* 跳过：没发任何请求，用低对比色与「已处理」区分开 */
.w-stage.skip {
  color: var(--muted);
}
.w-stage.bad {
  color: #e88;
}
/* 本轮处置结果汇总 */
.outcomes {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
}
.outcome {
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  color: #c3cbd7;
  background: #15181d;
}
.outcome.ok {
  color: #7bd88f;
  border-color: rgba(123, 216, 143, 0.35);
}
.outcome.skip {
  color: var(--muted);
}
.outcome.pause {
  color: #e8c27a;
  border-color: rgba(232, 194, 122, 0.35);
}
.outcome.bad {
  color: #e88;
  border-color: rgba(238, 136, 136, 0.35);
}
.errors {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.err {
  font-size: 12px;
  color: #e88;
}

/* ---- 外观 · 壁纸 ---- */
.wallpaper-row {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.wallpaper-label {
  width: 96px;
  flex-shrink: 0;
  font-size: 14px;
}
.wallpaper-preview {
  width: 132px;
  height: 74px;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--border);
  background: #0d0f12;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.wallpaper-preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.wallpaper-preview.off img {
  opacity: 0.45;
}
.wallpaper-empty {
  color: var(--muted);
  font-size: 12px;
}
.wallpaper-actions {
  display: flex;
  gap: 8px;
}
.blur-slider {
  /* 固定宽度但允许整行换行带走它；max-width 兜底，永远不会超出卡片 */
  flex: 0 0 200px;
  max-width: 100%;
  min-width: 0;
}
/* 动画时长：滑杆 + 右侧秒数读数 */
.anim-ctrl {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 0 0 auto;
  flex-wrap: wrap;
  min-width: 0;
}
.anim-value {
  color: var(--muted);
  font-size: 13px;
  min-width: 44px;
  text-align: right;
}
.card-size-ctrl {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  justify-content: flex-end;
  min-width: 0;
}

/* ---- 外观 · 主题配色 ---- */
.color-ctrl {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  /* 换行时靠右对齐，色块 / 拾色器 / 十六进制输入不会散在左边 */
  justify-content: flex-end;
  min-width: 0;
}
.swatch {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  cursor: pointer;
  border: 2px solid transparent;
  box-shadow: 0 0 0 1px var(--border);
  transition: transform var(--anim-duration);
}
.swatch:hover {
  transform: scale(1.1);
}
.swatch.active {
  border-color: var(--text);
}
.hex-input {
  width: 108px;
  flex: 0 0 auto;
}
.color-reset {
  padding-top: 6px;
}

/* ---- 平板 / 窄屏：左导航改为顶部横滑分区签，内容回落单列 ---- */
@media (max-width: 1024px) {
  .settings-shell {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  .settings-nav {
    top: 68px;
    flex-direction: row;
    overflow-x: auto;
    gap: 6px;
    padding: 6px;
    border-radius: 12px;
    scrollbar-width: none;
  }
  .settings-nav::-webkit-scrollbar {
    display: none;
  }
  .nav-item {
    padding: 7px 12px;
  }
  .settings-body {
    grid-template-columns: minmax(0, 1fr);
  }
  .settings-section.span-2 {
    grid-column: auto;
  }
  .settings-section {
    scroll-margin-top: 130px;
  }
  .material-grid {
    grid-template-columns: minmax(0, 1fr);
    column-gap: 0;
  }
}
/* 1000px 以下顶栏会换成两行，签条要跟着下移，否则被压住 */
@media (max-width: 1000px) and (min-width: 761px) {
  .settings-nav {
    top: 104px;
  }
}
/* ---- 移动端：单分区视图（其余分区 v-show 隐藏） ---- */
@media (max-width: 760px) {
  .settings {
    gap: 12px;
  }
  .settings-head h2 {
    font-size: 18px;
  }
  .settings-shell {
    gap: 10px;
  }
  .settings-nav {
    top: 56px;
  }
  .card {
    padding: 14px;
    border-radius: 12px;
  }
  /* 设置项：标签在上、控件通栏，长说明不再把控件挤出卡片 */
  .setting-row {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
    padding: 10px 0;
  }
  .setting-label {
    flex: 0 0 auto;
  }
  .blur-slider,
  .anim-ctrl {
    flex: 0 0 auto;
    width: 100%;
  }
  .card-size-ctrl,
  .color-ctrl {
    justify-content: flex-start;
    width: 100%;
  }
  .path-row {
    flex-wrap: wrap;
  }
  .wallpaper-label {
    width: 84px;
  }
  .wallpaper-preview {
    width: 104px;
    height: 58px;
  }
  /* iOS 聚焦输入框会自动放大页面，移动端字号固定 16px */
  .settings :deep(.el-input__inner),
  .settings :deep(.el-textarea__inner) {
    font-size: 16px;
  }
  .job-block .worker-line {
    flex-wrap: wrap;
  }
}

/*
 * 窄屏：设置项改为「标签在上、控件在下并占满整行」，
 * 控件不再被长说明文字挤到卡片外面。
 */
@media (max-width: 640px) {
  .setting-row {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .setting-label {
    flex: 0 0 auto;
  }
  .blur-slider {
    flex: 0 0 auto;
    width: 100%;
  }
  .card-size-ctrl,
  .color-ctrl,
  .anim-ctrl {
    justify-content: flex-start;
  }
}

/*
 * 设置页里的 EP 状态标签与滑块：浅色主题给的是「浅底 + 彩字」，
 * 压在深色卡片上会发白、看不出状态；这里统一成半透明底 + 提亮文字。
 * （按钮 / 输入框 / 分段控件 / 开关 / 进度条已由 App.vue 的全局反色覆盖）
 */
.settings :deep(.el-tag) {
  --el-tag-bg-color: rgba(255, 255, 255, 0.08);
  --el-tag-border-color: rgba(255, 255, 255, 0.18);
  --el-tag-text-color: var(--panel-fg);
  --el-tag-hover-color: var(--accent);
}
.settings :deep(.el-tag--success) {
  --el-tag-bg-color: rgba(103, 194, 58, 0.16);
  --el-tag-border-color: rgba(103, 194, 58, 0.34);
  --el-tag-text-color: #9be072;
}
.settings :deep(.el-tag--warning) {
  --el-tag-bg-color: rgba(230, 162, 60, 0.16);
  --el-tag-border-color: rgba(230, 162, 60, 0.34);
  --el-tag-text-color: #f2c078;
}
.settings :deep(.el-tag--danger) {
  --el-tag-bg-color: rgba(245, 108, 108, 0.16);
  --el-tag-border-color: rgba(245, 108, 108, 0.34);
  --el-tag-text-color: #ff9b9b;
}
.settings :deep(.el-slider) {
  --el-slider-runway-bg-color: rgba(255, 255, 255, 0.16);
  --el-slider-stop-bg-color: rgba(255, 255, 255, 0.55);
}
.settings :deep(.el-slider__marks-text) {
  color: var(--panel-muted);
}
</style>
