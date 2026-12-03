# Generate the SwiftPM package and its Fabric host before CocoaPods resolves source paths.
require 'pathname'
Pod::Executable.execute_command('node', [File.join(__dir__, 'generate.mjs')])
artifact = File.read(File.join(__dir__, 'build', 'artifact')).strip
host = File.join(__dir__, 'build', artifact, 'ReactNative')
require File.join(host, 'BloomIslandHost.rb')
bloom_island_podspec(host, __dir__, supporting_products: ['ChatAttachments']).tap do |s|
  s.source_files = [s.attributes_hash['source_files']].flatten + ['attachments/*.{mm,swift}']
  if File.file?(File.join(host, '..', 'Sources', 'ChatAttachments', 'MessageLinkContent.swift'))
    config = (s.attributes_hash['pod_target_xcconfig'] || {}).dup
    flags = config.fetch('SWIFT_ACTIVE_COMPILATION_CONDITIONS', '$(inherited)')
    config['SWIFT_ACTIVE_COMPILATION_CONDITIONS'] = "#{flags} BLOOM_HAS_MESSAGE_LINK"
    s.pod_target_xcconfig = config
  end
  s.ios.deployment_target = '16.4'
end
