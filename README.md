# ORBIT Music

在音乐宇宙里漫游的桌面播放器。使用 React、Electron、WebGL 声波地形与 Liquid DOM 液态玻璃，将歌单、歌词和实时律动放在同一个空间里。

**当前版本：2.2.7** · [官网与下载引导页](https://music.likeasuka.icu/) · [下载 Windows 版](https://github.com/RootinTu/OrbitMusic/releases/latest) · [更新记录](CHANGELOG.md)

## 应用截图

截图使用项目中的示例曲目、真实封面与 LRC 展示界面；Windows 应用首次启动由用户自行导入歌单，不自动载入示例曲库。

### 音乐宇宙与液态玻璃播放栏

![ORBIT 桌面音乐宇宙](docs/screenshots/orbit-desktop.png)

### 实时折射的歌单菜单

![液态玻璃歌单切换菜单](docs/screenshots/orbit-playlist.png)

### 收起播放栏，保留音乐与律动

![播放栏收起状态](docs/screenshots/orbit-collapsed.png)

## 3D 音频律动背景

桌面端内置 3 种 WebGL2 实时音频律动背景，可通过右下角背景切换按钮（`✦`）一键轮换，实时响应音频频谱与节拍：

### 声波地形

3D 立体柱阵随高低频能量与鼓点扩散起伏。

![声波地形 3D 律动动图](docs/demos/orbit-3d-terrain.gif)

### 光门走廊

螺旋旋转的极简八边形光门与节拍冲击波，搭配黑曜石镜面地板反射。

![光门走廊 3D 律动动图](docs/demos/orbit-3d-corridor.gif)

### 镜面水波

黑曜石月光镜面水面，随低频涌动并在主节拍与高音点缀处漾开克制的同心涟漪。

![镜面水波 3D 律动动图](docs/demos/orbit-3d-water.gif)

## 2.1.0 更新

- Windows 自定义标题栏，与音乐内容和顶部控件衔接。
- 底部播放栏、顶部胶囊和标题栏分别使用三档光学材质；歌单、音质、输出菜单及收起态播放栏统一接入玻璃效果。
- 支持完整动态背景的实时折射、边缘高光与轻微色散，音乐封面和声波地形延伸到顶部控件下方。
- 普通浏览器使用带柔和边线的 CSS 模糊回退；移动端继续采用轻量渲染。
- 调整较窄桌面窗口的顶部布局，菜单内容滚动时玻璃轮廓保持原位。
- 修复卡片超出窗口的问题；保留原有卡片大小并微调左右边距，上下尽量铺满窗口，可延伸到顶部按钮和底部播放栏后方。
- 球面布局随窗口和缩放自适应，拖动时保留安全边距；统一 Windows 任务栏、窗口与安装包图标。

## 开始使用

1. 从 [Releases](https://github.com/RootinTu/OrbitMusic/releases/latest) 下载 Windows x64 安装版、便携 EXE 或 ZIP 解压版。
2. ZIP 版须完整解压，保留 `resources`、`locales` 和 DLL 等文件，再运行 `ORBIT Music.exe`。
3. 点击顶部 **音乐桥**。QQ 音乐、网易云音乐可登录账号后搜索或导入歌单；酷狗音乐在桌面版通过官网登录后，回到音乐桥读取账号的网络收藏歌单。
4. 每个歌单最多导入 **30 首**，通过顶部歌单菜单切换当前播放列表。
5. QQ 音乐和网易云音乐都登录后，点击顶部头像即可在两者之间切换并恢复上次使用的歌单。点击旁边的 **⋯** 可管理账号或导入歌曲。

音源以各音乐平台返回结果为准。酷狗歌曲使用同一个已登录会话在酷狗官方窗口播放，是否可播由酷狗网页端判定；进度、音量与播放控制在酷狗窗口内操作。

## 功能

- 球面卡片拖动漫游、当前歌曲聚焦、暂停与切歌、随机及循环播放。
- 音量、播放进度与音频输出选择，断点续播和播放时保持屏幕常亮。
- 同步 LRC 歌词；QQ QRC、网易云 YRC 与酷狗 KRC 提供有效逐字时间时使用真实逐字高亮，不生成估算歌词。
- WebGL2 实时 3D 律动背景（声波地形、光门走廊、镜面水波）；移动端及不支持 WebGL2 的环境自动回退轻量点阵背景。
- 播放栏收起 / 展开、歌单切换、听觉手记和 Windows 远程更新。

## 液态玻璃的运行条件

桌面端使用 [`@liquid-dom/core`](https://github.com/AndrewPrifer/liquid-dom) 的 WebGPU 渲染和 HTML-in-Canvas 实时背景纹理。Electron 已启用所需渲染功能；显卡或运行环境不支持时自动回退。

普通浏览器默认显示 CSS 回退效果，包含模糊、反光与半透明边线。真实背景折射需要浏览器同时支持 WebGPU 和 HTML-in-Canvas；仅使用 CSS 无法实现同样的像素位移。

## 本地开发

```powershell
npm install
npm run dev
```

访问 <http://127.0.0.1:8765/>。

桌面联调使用 `npm run dev:electron`。

```powershell
npm test
npm run build
```

网页构建产物位于 `dist/`。网页示例音频、封面及歌词位于 `public/assets/`；桌面应用使用用户导入的歌单。

## Windows 构建与发布

### 方式一：GitHub Actions 云端自动发布（推荐，不限电脑）

在仓库 **Settings → Secrets and variables → Actions** 配置 `ORBIT_UPDATE_PRIVATE_KEY`（Ed25519 更新清单签名私钥；如需 EXE 代码签名可额外配置 `CSC_LINK` 和 `CSC_KEY_PASSWORD`）后，在任意电脑更新 `package.json` 版本号并推送版本标签即可自动构建、签名并发布：

```powershell
git tag v2.2.8
git push origin v2.2.8
```

也可以在 GitHub **Actions → Release Windows App** 页面点击 **Run workflow** 手动触发。

### 方式二：本地构建发布

```powershell
npm run release
```

发布流程会构建安装版、便携 EXE 和 ZIP，并更新 GitHub Release 及远程更新清单。构建输出默认在 `%TEMP%\orbit-build`，可通过 `ORBIT_BUILD_OUTPUT` 指定其他工作区外目录。

请从工作区外的构建目录启动测试版。部分受限工作区会给其中的 EXE 继承 Low 完整性标签，导致安装包无法写入临时文件或应用启动即退出；不要将测试 EXE 复制回这样的目录运行。

## 第三方与曲目信息

- [项目许可证（MIT，含非商业第三方约束说明）](LICENSE)
- [第三方说明与开源依赖许可证](THIRD_PARTY_NOTICES.md)
- [示例曲目来源](MUSIC_CREDITS.md) · [封面来源](COVER_SOURCES.md)

部分音乐桥登录逻辑参考 Sonic Topography，用于个人、非商业使用。请同时遵守第三方许可证和音乐平台使用条件。
