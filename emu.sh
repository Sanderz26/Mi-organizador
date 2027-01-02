set -x
adb root; sleep 5; adb wait-for-device
adb install -r -g android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -a android.settings.SETTINGS; sleep 6
adb logcat -c
adb shell am start -n com.roa.organizador/.ScreenAsk; sleep 6
adb exec-out screencap -p > dialogo.png
for n in 1 2; do
  adb shell uiautomator dump /sdcard/u.xml; adb pull /sdcard/u.xml u$n.xml
  XY=$(python3 -c "
import re,sys
s=open('u$n.xml').read()
for m in re.finditer(r'<node[^>]*>',s):
    t=m.group(0)
    if re.search(r'text=\"(Start( now)?|Share screen|Next|Start recording)\"',t,re.I) or 'resource-id=\"android:id/button1\"' in t:
        a=list(map(int,re.findall(r'\d+',re.search(r'bounds=\"([^\"]+)\"',t).group(1)))); print((a[0]+a[2])//2,(a[1]+a[3])//2); break
")
  [ -n "$XY" ] && adb shell input tap $XY; sleep 4
done
adb logcat -d | grep -E "ARIESCAP|AndroidRuntime|FATAL" | head -40
adb pull /sdcard/Android/data/com.roa.organizador/files/cap.jpg cap.jpg || true
adb shell dumpsys media_projection | head -5
adb exec-out screencap -p > despues.png
set +x
python3 -c "
import re
for n in (1,2):
    try: print('TXT',n,re.findall(r'text=\"([^\"]+)\"',open('u%d.xml'%n).read())[:12])
    except Exception as e: print(e)"
echo "B64INI"; base64 -w 150 cap.jpg | sed 's/^/B64:/'; echo "B64FIN"
