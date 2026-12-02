import QtQuick 2.0;
import calamares.slideshow 1.0;
Presentation {
    id: presentation
    function onActivate() { }
    function onLeave() { }
    Slide {
        Text {
            anchors.centerIn: parent
            color: "#203020"
            font.pixelSize: 18
            horizontalAlignment: Text.AlignHCenter
            text: "Installing Project Nomad.<br/><br/>After the first reboot the box sets itself up:<br/>" +
                  "detects GPUs and SDRs, starts the Command Center (port 8080),<br/>" +
                  "then downloads Wikipedia, the survival library and an AI model.<br/>" +
                  "Watch progress at http://&lt;this-box&gt;:8099"
        }
    }
}
