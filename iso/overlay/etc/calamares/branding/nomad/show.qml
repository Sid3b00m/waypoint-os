import QtQuick 2.0;
import calamares.slideshow 1.0;
Presentation {
    id: presentation
    function onActivate() { }
    function onLeave() { }
    Slide {
        Text {
            anchors.centerIn: parent
            color: "#424420"
            font.pixelSize: 18
            horizontalAlignment: Text.AlignHCenter
            text: "<b>Installing Waypoint OS</b><br/>offline survival knowledge and AI server<br/><br/>After the first reboot the box sets itself up:<br/>" +
                  "detects GPUs and SDRs, starts the Command Center (port 8080),<br/>" +
                  "then downloads Wikipedia, the survival library and an AI model.<br/>" +
                  "Watch progress at http://&lt;this-box&gt;:8080 (Command Center) or :8099<br/><br/>" +
                  "<small>Free and open source (Apache-2.0). See /usr/share/doc/waypoint-os/NOTICE.</small>"
        }
    }
}
