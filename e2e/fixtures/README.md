# 媒体测试素材

`result-sample.webm` 是 FFmpeg `testsrc2` 生成的 1 秒、160×120、VP8 视频，用于真实解码与播放测试，没有外部素材。

```sh
ffmpeg -f lavfi -i testsrc2=size=160x120:rate=10 -t 1 -c:v libvpx result-sample.webm
```

素材已随项目提供，运行测试不需要安装 FFmpeg。无头浏览器可能不为未显示的 Canvas 提供录制帧，因此测试不依赖临时屏幕录制。
