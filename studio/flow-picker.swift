import AppKit
import ApplicationServices

func fail(_ msg: String) -> Never { fputs(msg+"\n",stderr); exit(1) }
func attr(_ e:AXUIElement,_ key:String)->CFTypeRef? {
    var v:CFTypeRef?
    AXUIElementCopyAttributeValue(e,key as CFString,&v)
    return v
}
func role(_ e:AXUIElement)->String { attr(e,"AXRole") as? String ?? "" }
func children(_ e:AXUIElement)->[AXUIElement] { attr(e,"AXChildren") as? [AXUIElement] ?? [] }
func find(_ e:AXUIElement, _ depth:Int, _ match:(AXUIElement)->Bool)->AXUIElement? {
    if match(e) { return e }
    if depth>0 && !["AXWebArea","AXScrollBar","AXOutline","AXTable","AXBrowser"].contains(role(e)) {
        for child in children(e) { if let v=find(child,depth-1,match){return v} }
    }
    return nil
}
func pause(_ s:Double){Thread.sleep(forTimeInterval:s)}
func until(_ msg:String, _ fn:()->AXUIElement?)->AXUIElement {
    for _ in 0..<35 { if let e=fn(){return e}; pause(0.15) }
    fail(msg)
}
guard AXIsProcessTrusted(), let app=NSWorkspace.shared.frontmostApplication,
      CommandLine.arguments.count==2 else {fail("缺少辅助功能权限")}
guard app.bundleIdentifier=="com.google.Chrome" else {fail("请将 Flow 窗口保持在前台")}
let path=CommandLine.arguments[1]
guard path.hasPrefix("/"), FileManager.default.isReadableFile(atPath:path) else {fail("素材不可读")}
let pid=app.processIdentifier
let ax=AXUIElementCreateApplication(pid)
func front(){
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier==pid else {fail("窗口已切换，选取已暂停")}
}
func key(_ k:CGKeyCode,_ flags:CGEventFlags=[],_ text:String?=nil){
    front()
    guard let win=(attr(ax,"AXWindows") as? [AXUIElement])?.first,
        children(win).contains(where:{CFEqual($0,sheet)}) else {fail("文件窗口已切换，选取已暂停")}
    for down in [true,false] {
        guard let e=CGEvent(keyboardEventSource:nil,virtualKey:k,keyDown:down) else {fail("无法输入路径")}
        e.flags=flags
        if let t=text { let units=Array(t.utf16); e.keyboardSetUnicodeString(stringLength:units.count,unicodeString:units) }
        e.post(tap:.cghidEventTap)
    }
}
let sheet=until("未识别 Chrome 的文件选择框"){
    front()
    guard let win=(attr(ax,"AXWindows") as? [AXUIElement])?.first else {return nil}
    guard (attr(win,"AXTitle") as? String ?? "").contains("Flow") else {return nil}
    return children(win).first{role($0)=="AXSheet" && find($0,4,{role($0)=="AXButton" && ["打开","開啟","Open"].contains(attr($0,"AXTitle") as? String ?? "")}) != nil}
}
func field()->AXUIElement? {
    guard let v=attr(ax,"AXFocusedUIElement"),CFGetTypeID(v)==AXUIElementGetTypeID() else{return nil}
    let e=v as! AXUIElement
    return ["AXTextField","AXComboBox"].contains(role(e)) && attr(e,"AXSubrole") as? String != "AXSearchField" ? e:nil
}
key(5,[.maskCommand,.maskShift])
pause(0.4)
let box=until("未能打开前往文件路径输入框",field)
key(0,.maskCommand)
pause(0.1)
var rest=path[...]
while !rest.isEmpty {
    let chunk=rest.prefix(14)
    key(0,[],String(chunk))
    rest=rest.dropFirst(chunk.count)
    pause(0.035)
}
pause(0.55)
guard let current=field(),CFEqual(current,box),attr(box,"AXValue") as? String==path else {fail("选择框路径核验失败，未上传")}
key(36)
pause(0.65)
_=until("文件未选中，请在工作台定位素材"){
    front()
    guard field()==nil else {return nil}
    return find(sheet,4){role($0)=="AXButton" && ["打开","開啟","Open"].contains(attr($0,"AXTitle") as? String ?? "") && attr($0,"AXEnabled") as? Bool==true}
}
front()
key(36)
