// Tell the escalation desk about cases that were just escalated. Cases that are loaded as escalated send nothing.
trigger CaseEscalated on Case (after update) {
    List<Case> escalated = new List<Case>();
    for (Case c : Trigger.new) {
        if (c.IsEscalated && !Trigger.oldMap.get(c.Id).IsEscalated) {
            escalated.add(c);
        }
    }
    if (!escalated.isEmpty()) {
        EscalationEvent.send(escalated);
    }
}
