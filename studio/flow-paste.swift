import AppKit
let args=Array(CommandLine.arguments.dropFirst())
let p=NSPasteboard.general
let prior=(p.pasteboardItems ?? []).map { old -> NSPasteboardItem in
 let item=NSPasteboardItem()
 for type in old.types { if let data=old.data(forType:type){item.setData(data,forType:type)} }
 return item
}
let task=Process()
task.executableURL=URL(fileURLWithPath:NSHomeDirectory()+"/.local/bin/agent-desktop")
task.arguments=["press","--headed","--app","Google Chrome","--window-id",args[0],"cmd+v"]
p.clearContents()
if args[1]=="text"{p.setString(args[2],forType:.string)}
else {p.writeObjects(args.dropFirst(2).map{NSURL(fileURLWithPath:$0)})}
let count=p.changeCount
defer{if p.changeCount==count {p.clearContents();p.writeObjects(prior)}}
try task.run()
task.waitUntilExit()
Thread.sleep(forTimeInterval:0.65)
