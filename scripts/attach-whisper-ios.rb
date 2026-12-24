require "xcodeproj"

project_path = "ios/App/App.xcodeproj"
project = Xcodeproj::Project.open(project_path)
target = project.targets.find { |item| item.name == "App" }
abort "Could not find the Capacitor App target in #{project_path}" unless target

app_group = project.main_group.find_subpath("App", true)
plugin_ref = app_group.files.find { |file| file.path == "TranscribelyWhisperPlugin.swift" }
plugin_ref ||= app_group.new_file("TranscribelyWhisperPlugin.swift")
unless target.source_build_phase.files_references.include?(plugin_ref)
  target.source_build_phase.add_file_reference(plugin_ref)
end

framework_group = app_group.find_subpath("Frameworks", true)
framework_ref = framework_group.files.find { |file| file.path == "whisper.framework" }
framework_ref ||= framework_group.new_file("whisper.framework")
unless target.frameworks_build_phase.files_references.include?(framework_ref)
  target.frameworks_build_phase.add_file_reference(framework_ref)
end

target.build_configurations.each do |configuration|
  configuration.build_settings["IPHONEOS_DEPLOYMENT_TARGET"] = "16.4"
end

project.save
puts "Attached the local Whisper plugin and framework to the App target."
