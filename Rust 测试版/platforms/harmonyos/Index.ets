// MEOW Beta · HarmonyOS ArkTS 客户端（只读提取，连接桌面/服务器守护进程）
import { meow_info, meow_call } from 'libmeow_ohos.so';
import http from '@ohos.net.http';

@Entry
@Component
struct Index {
  @State host: string = 'http://192.168.1.100:17800';
  @State token: string = '';
  @State urls: string = '';
  @State output: string = 'MEOW Beta · HarmonyOS · 只读提取';
  @State lang: string = 'zh-CN';

  private async call(method: string, params: Record<string, Object> = {}): Promise<void> {
    try {
      const req = http.createHttp();
      const res = await req.request(this.host.trim() + '/api', {
        method: http.RequestMethod.POST,
        header: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + this.token
        },
        extraData: JSON.stringify({ method: method, params: params })
      });
      this.output = `${res.result}`;
      req.destroy();
    } catch (e) {
      this.output = '连接失败：' + JSON.stringify(e);
    }
  }

  build() {
    Column({ space: 10 }) {
      Text('MEOW Beta · HarmonyOS').fontSize(22).fontWeight(FontWeight.Bold)
      TextInput({ placeholder: 'http://<电脑IP>:17800', text: this.host })
        .onChange((v: string) => { this.host = v })
      TextInput({ placeholder: '8 位配对码', text: this.token })
        .onChange((v: string) => { this.token = v })
      Row({ space: 8 }) {
        Button('检查连接').onClick(() => this.call('daemon-info'))
        Button('启动浏览器').onClick(() => this.call('launch-edge'))
        Button('抓取二维码').onClick(() => this.call('qr-login-fetch'))
      }
      Button('发现课程').onClick(() => this.call('discover-courses'))
      TextArea({ placeholder: '每行一个页面 URL', text: this.urls })
        .height(100)
        .onChange((v: string) => { this.urls = v })
      Button('提取所选（只读）').onClick(() => {
        const list = this.urls.split('\n').map((s: string) => s.trim()).filter((s: string) => s.length > 0);
        this.call('extract', { 'urls': list, 'waitMs': 9000, 'mode': '课程例题' });
      })
      Scroll() {
        Text(this.output).fontSize(12)
      }.height(160)
    }
    .padding(20)
    .width('100%')
    .height('100%')
    .onAppear(() => {
      this.output = meow_info();
      this.output += '\n' + meow_call('set-language', JSON.stringify({ 'lang': this.lang }));
    })
  }
}
